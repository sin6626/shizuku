import { describe, expect, it, vi } from 'vitest';

import {
  createWordsMotionController,
  type WordsAnimatable,
} from '../components/ViewerWords';

interface FakeAnimationHandle {
  readonly keyframes: Keyframe[];
  readonly options?: KeyframeAnimationOptions;
  cancelled: boolean;
  finished: Promise<Animation>;
  finish(): void;
  cancel(): void;
}

function createFakeLine(initialFrame: Keyframe = { opacity: 1, transform: 'translateY(0px)', filter: 'blur(0px)' }) {
  const handles: FakeAnimationHandle[] = [];
  let liveFrame: Keyframe = { ...initialFrame };

  const line: WordsAnimatable & {
    readonly handles: FakeAnimationHandle[];
    setLiveFrame(frame: Keyframe): void;
    readFrame(): Keyframe;
  } = {
    handles,
    setLiveFrame(frame) {
      liveFrame = { ...frame };
    },
    readFrame() {
      return { ...liveFrame };
    },
    animate(keyframes: Keyframe[], options?: KeyframeAnimationOptions): Animation {
      let resolveFinished!: (value: Animation) => void;
      let rejectFinished!: (reason?: unknown) => void;
      const finished = new Promise<Animation>((resolve, reject) => {
        resolveFinished = resolve;
        rejectFinished = reject;
      });
      // Prevent unhandled rejection noise when cancelled in tests.
      void finished.catch(() => undefined);

      const handle: FakeAnimationHandle = {
        keyframes,
        options,
        cancelled: false,
        finished,
        finish() {
          resolveFinished(handle as unknown as Animation);
        },
        cancel() {
          if (!handle.cancelled) {
            handle.cancelled = true;
            rejectFinished(new DOMException('Animation aborted', 'AbortError'));
          }
        },
      };
      handles.push(handle);
      return handle as unknown as Animation;
    },
  };

  return line;
}

const flushMicrotasks = async () => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};

describe('ViewerWords motion controller', () => {
  it('holds fill:forwards exit animations until data-shown="false" commits (prevents 1-frame close flash)', async () => {
    const controller = createWordsMotionController(false);
    const lines = [createFakeLine(), createFakeLine(), createFakeLine()];
    let shown = false;
    const setShown = vi.fn((next: boolean) => {
      shown = next;
    });

    // 1. Initial mount while hidden starts zero animations.
    controller.sync({
      lines,
      open: false,
      turned: false,
      reduced: false,
      shown,
      turnDelayMs: 180,
      readFrame: (l) => (l as (typeof lines)[number]).readFrame(),
      setShown,
    });
    expect(lines.every((l) => l.handles.length === 0)).toBe(true);

    // 2. Open words and let entrance settle.
    const cleanupOpen = controller.sync({
      lines,
      open: true,
      turned: false,
      reduced: false,
      shown,
      turnDelayMs: 180,
      readFrame: (l) => (l as (typeof lines)[number]).readFrame(),
      setShown,
    });
    expect(shown).toBe(true);
    expect(controller.phase).toBe('entering');
    lines.forEach((l) => l.handles[0]!.finish());
    await flushMicrotasks();
    expect(controller.phase).toBe('shown');

    // 3. Close words.
    cleanupOpen();
    setShown.mockClear();
    let committedShown = true;
    const asyncSetShown = vi.fn((next: boolean) => {
      // Simulate React 19 async commit: `setShown(false)` schedules a render, NOT an immediate DOM commit.
      void next;
    });

    controller.sync({
      lines,
      open: false,
      turned: false,
      reduced: false,
      shown: committedShown,
      turnDelayMs: 180,
      readFrame: (l) => (l as (typeof lines)[number]).readFrame(),
      setShown: asyncSetShown,
    });
    expect(controller.phase).toBe('leaving');

    const leavingHandles = lines.map((l) => l.handles[1]!);
    expect(leavingHandles.every((h) => h.options?.fill === 'forwards')).toBe(true);
    expect(leavingHandles.every((h) => h.keyframes[0]?.opacity === 1)).toBe(true);
    expect(leavingHandles.every((h) => h.keyframes[1]?.opacity === 0)).toBe(true);

    // 4. Exit animations finish -> React's setShown(false) is requested,
    //    but leaving handles MUST remain uncancelled so fill:forwards holds opacity:0 until DOM commit!
    leavingHandles.forEach((h) => h.finish());
    await flushMicrotasks();
    expect(asyncSetShown).toHaveBeenCalledWith(false);
    expect(leavingHandles.every((h) => h.cancelled === false)).toBe(true);

    // 5. Once React commits `data-shown="false"` (visibility: hidden), releaseHidden cancels them cleanly.
    committedShown = false;
    controller.releaseHidden(false, committedShown);
    expect(leavingHandles.every((h) => h.cancelled === true)).toBe(true);
    expect(controller.phase).toBe('hidden');
    expect(controller.activeAnimations).toHaveLength(0);
  });

  it('snapshots live frames and cancels in-flight entrance animations when interrupted mid-entrance', () => {
    const controller = createWordsMotionController(false);
    const lines = [
      createFakeLine({ opacity: 0.85, transform: 'translateY(1px)', filter: 'blur(1px)' }),
      createFakeLine({ opacity: 0.35, transform: 'translateY(5px)', filter: 'blur(4px)' }),
      createFakeLine({ opacity: 0, transform: 'translateY(8px)', filter: 'blur(6px)' }),
    ];
    let shown = false;

    const cleanupOpen = controller.sync({
      lines,
      open: true,
      turned: false,
      reduced: false,
      shown,
      turnDelayMs: 180,
      readFrame: (l) => (l as (typeof lines)[number]).readFrame(),
      setShown: (next) => {
        shown = next;
      },
    });
    const enterHandles = lines.map((l) => l.handles[0]!);

    // Close mid-entrance before entrance finishes.
    cleanupOpen();
    controller.sync({
      lines,
      open: false,
      turned: false,
      reduced: false,
      shown,
      turnDelayMs: 180,
      readFrame: (l) => (l as (typeof lines)[number]).readFrame(),
      setShown: (next) => {
        shown = next;
      },
    });

    // All entrance handles MUST be cancelled so delayed lines never pop in during close.
    expect(enterHandles.every((h) => h.cancelled === true)).toBe(true);

    // Each leaving handle starts from the line's snapped live opacity (0.85, 0.35, 0) rather than 1.
    const leaveHandles = lines.map((l) => l.handles[1]!);
    expect(leaveHandles.map((h) => h.keyframes[0]?.opacity)).toEqual([0.85, 0.35, 0]);
    expect(leaveHandles.map((h) => h.keyframes[1]?.opacity)).toEqual([0, 0, 0]);
  });

  it('reopens smoothly mid-close from live frames and ignores the superseded leaving finish', async () => {
    const controller = createWordsMotionController(true);
    const lines = [
      createFakeLine({ opacity: 1, transform: 'translateY(0px)', filter: 'blur(0px)' }),
      createFakeLine({ opacity: 1, transform: 'translateY(0px)', filter: 'blur(0px)' }),
    ];
    let shown = true;
    const setShown = vi.fn((next: boolean) => {
      shown = next;
    });

    const cleanupLeave = controller.sync({
      lines,
      open: false,
      turned: false,
      reduced: false,
      shown,
      turnDelayMs: 180,
      readFrame: (l) => (l as (typeof lines)[number]).readFrame(),
      setShown,
    });
    const leaveHandles = lines.map((l) => l.handles[0]!);

    // Mid-close at ~50% opacity, user reopens.
    lines.forEach((l) => l.setLiveFrame({ opacity: 0.48, transform: 'translateY(-2px)', filter: 'blur(2px)' }));
    cleanupLeave();
    setShown.mockClear();

    controller.sync({
      lines,
      open: true,
      turned: false,
      reduced: false,
      shown,
      turnDelayMs: 180,
      readFrame: (l) => (l as (typeof lines)[number]).readFrame(),
      setShown,
    });

    // Old leaving handles were cancelled AFTER snapshotting 0.48, and reopen starts from 0.48 with 0 delay.
    expect(leaveHandles.every((h) => h.cancelled === true)).toBe(true);
    const reopenHandles = lines.map((l) => l.handles[1]!);
    expect(reopenHandles.every((h) => h.keyframes[0]?.opacity === 0.48)).toBe(true);
    expect(reopenHandles.every((h) => h.keyframes[1]?.opacity === 1)).toBe(true);
    expect(reopenHandles.every((h) => h.options?.delay === 0)).toBe(true);

    // Even if a stale finish resolves, shown stays true.
    await flushMicrotasks();
    expect(shown).toBe(true);
    expect(setShown).toHaveBeenCalledWith(true);
    expect(setShown).not.toHaveBeenCalledWith(false);
  });

  it('hides immediately without flashing when turning to another photo while closing or under reduced motion', () => {
    const controller = createWordsMotionController(true);
    const lines = [createFakeLine()];
    let shown = true;
    const setShown = vi.fn((next: boolean) => {
      shown = next;
    });

    // Start closing.
    const cleanupLeave = controller.sync({
      lines,
      open: false,
      turned: false,
      reduced: false,
      shown,
      turnDelayMs: 180,
      readFrame: (l) => (l as (typeof lines)[number]).readFrame(),
      setShown,
    });
    const leaveHandle = lines[0]!.handles[0]!;

    // Turn photo while still closing: request setShown(false), keep leaveHandle active until releaseHidden.
    cleanupLeave();
    controller.sync({
      lines,
      open: false,
      turned: true,
      reduced: false,
      shown: true,
      turnDelayMs: 180,
      readFrame: (l) => (l as (typeof lines)[number]).readFrame(),
      setShown,
    });
    expect(setShown).toHaveBeenCalledWith(false);
    expect(leaveHandle.cancelled).toBe(false);

    controller.releaseHidden(false, false);
    expect(leaveHandle.cancelled).toBe(true);
    expect(controller.phase).toBe('hidden');

    // Reduced motion open & close never create animations.
    const reducedLines = [createFakeLine()];
    controller.sync({
      lines: reducedLines,
      open: true,
      turned: false,
      reduced: true,
      shown: false,
      turnDelayMs: 180,
      readFrame: (l) => (l as (typeof reducedLines)[number]).readFrame(),
      setShown,
    });
    expect(shown).toBe(true);
    expect(reducedLines[0]!.handles).toHaveLength(0);

    controller.sync({
      lines: reducedLines,
      open: false,
      turned: false,
      reduced: true,
      shown: true,
      turnDelayMs: 180,
      readFrame: (l) => (l as (typeof reducedLines)[number]).readFrame(),
      setShown,
    });
    expect(shown).toBe(false);
    expect(reducedLines[0]!.handles).toHaveLength(0);

    controller.dispose();
    expect(controller.phase).toBe('hidden');
  });
});
