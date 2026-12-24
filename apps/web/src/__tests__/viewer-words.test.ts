import type { PublicMediaDTO } from '@shizuku/shared';
import { act, createElement, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createWordsMotionController,
  ViewerWords,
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

function createFakeAnimation(
  keyframes: Keyframe[],
  options?: KeyframeAnimationOptions,
  onCancel?: () => void,
): FakeAnimationHandle {
  let resolveFinished!: (value: Animation) => void;
  let rejectFinished!: (reason?: unknown) => void;
  const finished = new Promise<Animation>((resolve, reject) => {
    resolveFinished = resolve;
    rejectFinished = reject;
  });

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
        onCancel?.();
        rejectFinished(new DOMException('Animation aborted', 'AbortError'));
      }
    },
  };

  return handle;
}

function createFakeLine(initialFrame: Keyframe = { opacity: 1, transform: 'translateY(0px)', filter: 'blur(0px)' }) {
  const handles: FakeAnimationHandle[] = [];
  let liveFrame: Keyframe = { ...initialFrame };

  const line: Required<WordsAnimatable> & {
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
      const handle = createFakeAnimation(keyframes, options);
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

const flushMacrotask = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const SAMPLE_MEDIA: PublicMediaDTO = {
  id: 'm_words_01',
  mediaType: 'image',
  mimeType: 'image/webp',
  sizeBytes: 240_000,
  width: 1086,
  height: 1448,
  durationMs: null,
  thumbUrl: 'https://media.example.test/thumb.webp',
  displayUrl: 'https://media.example.test/display.webp',
  thumbhash: '1QcSHQRnh493V4dIh4eXh1h4kJUI',
  dominantColor: '#1D4ED8',
  title: '雨后窗台',
  sourceUrl: 'https://example.test/photo/1',
  tags: ['rain'],
  createdAt: Date.UTC(2026, 11, 18, 12, 0),
};

const SAMPLE_PLACE = {
  beside: true,
  left: 760,
  top: 84,
  width: 300,
  height: 760,
};

/**
 * Minimal DOM host just large enough for `react-dom/client` `createRoot` + `<StrictMode>` to mount
 * `<ViewerWords />`, run real `useLayoutEffect` lifecycles, and inspect `data-shown` on every `animate`/`cancel`.
 */
function installMinimalDom(
  options: { withAnimate?: boolean; onCancel?: (box: { getAttribute(name: string): string | null }) => void } = {},
) {
  const { withAnimate = true, onCancel } = options;
  const allHandles: FakeAnimationHandle[] = [];

  class FakeNode {
    nodeType: number;
    parentNode: FakeElement | null = null;
    childNodes: FakeNode[] = [];
    ownerDocument: FakeDocument;

    constructor(nodeType: number, ownerDocument: FakeDocument) {
      this.nodeType = nodeType;
      this.ownerDocument = ownerDocument;
    }

    get firstChild(): FakeNode | null {
      return this.childNodes[0] ?? null;
    }

    get nextSibling(): FakeNode | null {
      if (!this.parentNode) return null;
      const idx = this.parentNode.childNodes.indexOf(this);
      return idx >= 0 ? (this.parentNode.childNodes[idx + 1] ?? null) : null;
    }
  }

  class FakeText extends FakeNode {
    nodeValue: string;

    constructor(text: string, ownerDocument: FakeDocument) {
      super(3, ownerDocument);
      this.nodeValue = text;
    }
  }

  class FakeElement extends FakeNode {
    tagName: string;
    nodeName: string;
    namespaceURI: string;
    attributes = new Map<string, string>();
    style: Record<string, string> = {};
    handles: FakeAnimationHandle[] = [];
    disabled = false;
    type = '';
    href = '';
    target = '';
    rel = '';
    animate?: (keyframes: Keyframe[], opts?: KeyframeAnimationOptions) => Animation;

    constructor(tagName: string, ownerDocument: FakeDocument, namespaceURI = 'http://www.w3.org/1999/xhtml') {
      super(1, ownerDocument);
      this.tagName = tagName.toUpperCase();
      this.nodeName = this.tagName;
      this.namespaceURI = namespaceURI;
      if (withAnimate) {
        this.animate = (keyframes: Keyframe[], opts?: KeyframeAnimationOptions): Animation => {
          const handle = createFakeAnimation(keyframes, opts, () => {
            if (this.parentNode) {
              onCancel?.(this.parentNode);
            }
          });
          this.handles.push(handle);
          allHandles.push(handle);
          return handle as unknown as Animation;
        };
      }
    }

    get children(): FakeElement[] {
      return this.childNodes.filter((n): n is FakeElement => n instanceof FakeElement);
    }

    get className(): string {
      return this.attributes.get('class') ?? '';
    }

    set className(val: string) {
      this.attributes.set('class', val);
    }

    set textContent(val: string) {
      this.childNodes = [];
      if (val !== '') {
        this.appendChild(new FakeText(val, this.ownerDocument));
      }
    }

    setAttribute(name: string, value: string): void {
      this.attributes.set(name, String(value));
    }

    getAttribute(name: string): string | null {
      return this.attributes.get(name) ?? null;
    }

    removeAttribute(name: string): void {
      this.attributes.delete(name);
    }

    appendChild<T extends FakeNode>(child: T): T {
      if (child.parentNode) {
        child.parentNode.removeChild(child);
      }
      child.parentNode = this;
      this.childNodes.push(child);
      return child;
    }

    insertBefore<T extends FakeNode>(child: T, ref: FakeNode | null): T {
      if (child.parentNode) {
        child.parentNode.removeChild(child);
      }
      child.parentNode = this;
      if (!ref) {
        this.childNodes.push(child);
        return child;
      }
      const idx = this.childNodes.indexOf(ref);
      if (idx < 0) {
        this.childNodes.push(child);
      } else {
        this.childNodes.splice(idx, 0, child);
      }
      return child;
    }

    removeChild<T extends FakeNode>(child: T): T {
      const idx = this.childNodes.indexOf(child);
      if (idx >= 0) {
        this.childNodes.splice(idx, 1);
      }
      child.parentNode = null;
      return child;
    }

    querySelector(): FakeElement | null {
      return null;
    }

    querySelectorAll(): FakeElement[] {
      return [];
    }

    closest(): FakeElement | null {
      return null;
    }

    addEventListener(): void {}
    removeEventListener(): void {}
    dispatchEvent(): boolean {
      return true;
    }
  }

  class FakeDocument {
    nodeType = 9;
    defaultView: unknown = null;
    documentElement!: FakeElement;
    body!: FakeElement;
    activeElement: FakeElement | null = null;

    constructor() {
      this.documentElement = new FakeElement('html', this);
      this.body = new FakeElement('body', this);
      this.documentElement.appendChild(this.body);
    }

    createElement(tag: string): FakeElement {
      return new FakeElement(tag, this);
    }

    createElementNS(ns: string, tag: string): FakeElement {
      return new FakeElement(tag, this, ns);
    }

    createTextNode(text: string): FakeText {
      return new FakeText(text, this);
    }

    querySelector(): FakeElement | null {
      return null;
    }

    querySelectorAll(): FakeElement[] {
      return [];
    }

    closest(): FakeElement | null {
      return null;
    }

    addEventListener(): void {}
    removeEventListener(): void {}
  }

  const fakeDoc = new FakeDocument();
  const fakeWindow = {
    document: fakeDoc,
    navigator: { userAgent: 'vitest' },
    matchMedia: () => ({
      matches: false,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
    }),
    getComputedStyle: () => ({
      opacity: '1',
      transform: 'none',
      filter: 'none',
    }),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    HTMLElement: FakeElement,
    SVGElement: FakeElement,
    Element: FakeElement,
    Node: FakeNode,
    HTMLIFrameElement: class {},
  };
  fakeDoc.defaultView = fakeWindow;

  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('window', fakeWindow);
  vi.stubGlobal('document', fakeDoc);
  vi.stubGlobal('navigator', fakeWindow.navigator);
  vi.stubGlobal('getComputedStyle', fakeWindow.getComputedStyle);
  vi.stubGlobal('HTMLElement', FakeElement);
  vi.stubGlobal('SVGElement', FakeElement);
  vi.stubGlobal('Element', FakeElement);
  vi.stubGlobal('Node', FakeNode);

  const container = fakeDoc.createElement('div');
  fakeDoc.body.appendChild(container);
  return { container, allHandles };
}

let unhandledRejections: unknown[] = [];
const onUnhandledRejection = (reason: unknown) => {
  unhandledRejections.push(reason);
};

beforeEach(() => {
  unhandledRejections = [];
  process.on('unhandledRejection', onUnhandledRejection);
});

afterEach(async () => {
  await flushMacrotask();
  process.off('unhandledRejection', onUnhandledRejection);
  vi.unstubAllGlobals();
  expect(unhandledRejections).toEqual([]);
});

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

  it('snapshots live frames and cancels in-flight entrance animations when interrupted mid-entrance (zero unhandled rejections)', async () => {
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

    // Close mid-entrance before entrance finishes -> cancels 3 active handles with AbortError.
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

    expect(enterHandles.every((h) => h.cancelled === true)).toBe(true);
    const leaveHandles = lines.map((l) => l.handles[1]!);
    expect(leaveHandles.map((h) => h.keyframes[0]?.opacity)).toEqual([0.85, 0.35, 0]);
    expect(leaveHandles.map((h) => h.keyframes[1]?.opacity)).toEqual([0, 0, 0]);

    // Also cancel active leaving handles on dispose to prove zero unhandled AbortError rejections.
    controller.dispose();
    await flushMacrotask();
    expect(unhandledRejections).toEqual([]);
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

    expect(leaveHandles.every((h) => h.cancelled === true)).toBe(true);
    const reopenHandles = lines.map((l) => l.handles[1]!);
    expect(reopenHandles.every((h) => h.keyframes[0]?.opacity === 0.48)).toBe(true);
    expect(reopenHandles.every((h) => h.keyframes[1]?.opacity === 1)).toBe(true);
    expect(reopenHandles.every((h) => h.options?.delay === 0)).toBe(true);

    await flushMicrotasks();
    expect(shown).toBe(true);
    expect(setShown).toHaveBeenCalledWith(true);
    expect(setShown).not.toHaveBeenCalledWith(false);
  });

  it('never gets stuck hidden when reopened in the same microtask as exit finish or after direct close before releaseHidden', async () => {
    // Part A: Exit finishes -> setShown(false) fires -> reopen in the SAME microtask before releaseHidden runs!
    const controller = createWordsMotionController(true);
    const lines = [createFakeLine(), createFakeLine()];
    let pendingShown = true;
    const setShown = vi.fn((next: boolean) => {
      pendingShown = next;
    });

    const cleanupLeave = controller.sync({
      lines,
      open: false,
      turned: false,
      reduced: false,
      shown: true,
      turnDelayMs: 180,
      readFrame: (l) => (l as (typeof lines)[number]).readFrame(),
      setShown,
    });
    const leaveHandles = lines.map((l) => l.handles[0]!);
    lines.forEach((l) => l.setLiveFrame({ opacity: 0, transform: 'translateY(-4px)', filter: 'blur(4px)' }));

    // Trigger finish; in the same microtask (before releaseHidden has run and while committed `shown` is still true),
    // immediately reopen.
    leaveHandles.forEach((h) => h.finish());
    await Promise.resolve();
    await Promise.resolve();
    expect(setShown).toHaveBeenCalledWith(false);
    expect(controller.phase).toBe('hidden');

    cleanupLeave();
    setShown.mockClear();
    controller.sync({
      lines,
      open: true,
      turned: false,
      reduced: false,
      shown: true, // React hasn't even committed `shown = false` yet
      turnDelayMs: 180,
      readFrame: (l) => (l as (typeof lines)[number]).readFrame(),
      setShown,
    });

    expect(setShown).toHaveBeenCalledWith(true);
    expect(pendingShown).toBe(true);
    expect(leaveHandles.every((h) => h.cancelled === true)).toBe(true);
    expect(controller.phase).toBe('entering');
    const reopenHandles = lines.map((l) => l.handles[1]!);
    expect(reopenHandles.every((h) => h.keyframes[0]?.opacity === 0 && h.keyframes[1]?.opacity === 1)).toBe(true);

    // Part B: Direct close (reduced-motion / turned / all-transparent) sets phase='hidden' synchronously so
    // immediate reopen before releaseHidden ALWAYS calls setShown(true).
    const directCtrl = createWordsMotionController(true);
    const directLines = [createFakeLine()];
    const directSetShown = vi.fn();

    directCtrl.sync({
      lines: directLines,
      open: false,
      turned: false,
      reduced: true,
      shown: true,
      turnDelayMs: 180,
      readFrame: (l) => (l as (typeof directLines)[number]).readFrame(),
      setShown: directSetShown,
    });
    expect(directSetShown).toHaveBeenCalledWith(false);
    expect(directCtrl.phase).toBe('hidden');

    directSetShown.mockClear();
    directCtrl.sync({
      lines: directLines,
      open: true,
      turned: false,
      reduced: true,
      shown: true, // releaseHidden has not run yet
      turnDelayMs: 180,
      readFrame: (l) => (l as (typeof directLines)[number]).readFrame(),
      setShown: directSetShown,
    });
    expect(directSetShown).toHaveBeenCalledWith(true);
    expect(directCtrl.phase).toBe('shown');

    // Part C: All-transparent early close sets phase='hidden' so immediate reopen succeeds.
    const transparentCtrl = createWordsMotionController(true);
    const transparentLines = [createFakeLine({ opacity: 0, transform: 'translateY(8px)', filter: 'blur(6px)' })];
    const transparentSetShown = vi.fn();
    transparentCtrl.sync({
      lines: transparentLines,
      open: false,
      turned: false,
      reduced: false,
      shown: true,
      turnDelayMs: 180,
      readFrame: (l) => (l as (typeof transparentLines)[number]).readFrame(),
      setShown: transparentSetShown,
    });
    expect(transparentSetShown).toHaveBeenCalledWith(false);
    expect(transparentCtrl.phase).toBe('hidden');

    transparentSetShown.mockClear();
    transparentCtrl.sync({
      lines: transparentLines,
      open: true,
      turned: false,
      reduced: false,
      shown: true,
      turnDelayMs: 180,
      readFrame: (l) => (l as (typeof transparentLines)[number]).readFrame(),
      setShown: transparentSetShown,
    });
    expect(transparentSetShown).toHaveBeenCalledWith(true);
    expect(transparentCtrl.phase).toBe('entering');
  });

  it('degrades cleanly to synchronous show/hide when Element.prototype.animate is unavailable', () => {
    const controller = createWordsMotionController(false);
    const noAnimateLines: WordsAnimatable[] = [{}, {}];
    let shown = false;
    const setShown = vi.fn((next: boolean) => {
      shown = next;
    });

    expect(() =>
      controller.sync({
        lines: noAnimateLines,
        open: true,
        turned: false,
        reduced: false,
        shown,
        turnDelayMs: 180,
        readFrame: () => ({ opacity: 1 }),
        setShown,
      }),
    ).not.toThrow();
    expect(shown).toBe(true);
    expect(controller.phase).toBe('shown');
    expect(controller.activeAnimations).toHaveLength(0);

    expect(() =>
      controller.sync({
        lines: noAnimateLines,
        open: false,
        turned: false,
        reduced: false,
        shown,
        turnDelayMs: 180,
        readFrame: () => ({ opacity: 1 }),
        setShown,
      }),
    ).not.toThrow();
    expect(shown).toBe(false);
    expect(controller.phase).toBe('hidden');
    expect(controller.activeAnimations).toHaveLength(0);
  });

  it('hides immediately without flashing when turning to another photo while closing or under reduced motion', () => {
    const controller = createWordsMotionController(true);
    const lines = [createFakeLine()];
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
    const leaveHandle = lines[0]!.handles[0]!;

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
    expect(controller.phase).toBe('hidden');
    expect(leaveHandle.cancelled).toBe(false);

    controller.releaseHidden(false, false);
    expect(leaveHandle.cancelled).toBe(true);
    expect(controller.phase).toBe('hidden');

    controller.dispose();
    expect(controller.phase).toBe('hidden');
  });
});

describe('ViewerWords component under React <StrictMode>', () => {
  const renderWords = (open: boolean, media: PublicMediaDTO = SAMPLE_MEDIA) =>
    createElement(
      StrictMode,
      null,
      createElement(ViewerWords, {
        media,
        place: SAMPLE_PLACE,
        open,
        turnDelayMs: 180,
        drop: 22,
        wall: 40,
        copyState: 'idle',
        onCopy: () => undefined,
      }),
    );

  it('mounts cleanly under StrictMode, holds exit animations until data-shown="false" commits, and reopens without getting stuck', async () => {
    const cancelObservedShown: Array<string | null> = [];
    const { container, allHandles } = installMinimalDom({
      withAnimate: true,
      onCancel: (box) => {
        cancelObservedShown.push(box.getAttribute('data-shown'));
      },
    });
    const root = createRoot(container as unknown as Element);

    // 1. Initial mount with open={false} under StrictMode (double mount -> simulated unmount -> remount).
    await act(async () => {
      root.render(renderWords(false));
    });
    const box = container.children[0]!;
    expect(box.getAttribute('data-shown')).toBe('false');
    expect(allHandles).toHaveLength(0);

    // 2. Open words -> staggered entrance starts on every rendered child line.
    await act(async () => {
      root.render(renderWords(true));
    });
    expect(box.getAttribute('data-shown')).toBe('true');
    const enterHandles = [...allHandles];
    expect(enterHandles.length).toBeGreaterThanOrEqual(4);

    // Finish entrance animations.
    await act(async () => {
      enterHandles.forEach((h) => h.finish());
      await flushMicrotasks();
    });
    expect(box.getAttribute('data-shown')).toBe('true');

    // 3. Close words -> leaving animations run with fill:forwards.
    await act(async () => {
      root.render(renderWords(false));
    });
    const leavingHandles = allHandles.slice(enterHandles.length);
    expect(leavingHandles).toHaveLength(enterHandles.length);
    expect(leavingHandles.every((h) => h.options?.fill === 'forwards')).toBe(true);
    expect(box.getAttribute('data-shown')).toBe('true');

    // 4. Finish leaving animations -> every cancel() MUST observe data-shown="false" already on the DOM!
    cancelObservedShown.length = 0;
    await act(async () => {
      leavingHandles.forEach((h) => h.finish());
      await flushMicrotasks();
    });
    expect(box.getAttribute('data-shown')).toBe('false');
    expect(leavingHandles.every((h) => h.cancelled === true)).toBe(true);
    expect(cancelObservedShown).toHaveLength(leavingHandles.length);
    expect(cancelObservedShown.every((val) => val === 'false')).toBe(true);

    // 5. Reopen immediately -> enters cleanly and stays visible.
    await act(async () => {
      root.render(renderWords(true));
    });
    expect(box.getAttribute('data-shown')).toBe('true');
    const reopenHandles = allHandles.slice(enterHandles.length + leavingHandles.length);
    expect(reopenHandles).toHaveLength(enterHandles.length);

    // 6. Unmount cancels active reopen handles with zero unhandled rejections.
    await act(async () => {
      root.unmount();
    });
    expect(reopenHandles.every((h) => h.cancelled === true)).toBe(true);
  });

  it('preserves initial open={true} state across StrictMode simulated remount without spurious replay animations', async () => {
    const { container, allHandles } = installMinimalDom({ withAnimate: true });
    const root = createRoot(container as unknown as Element);

    await act(async () => {
      root.render(renderWords(true));
    });
    const box = container.children[0]!;
    expect(box.getAttribute('data-shown')).toBe('true');
    // StrictMode's simulated unmount/remount must NOT pollute phase to 'hidden' and trigger a bogus replay.
    expect(allHandles).toHaveLength(0);

    // Closing still works cleanly after StrictMode remount.
    await act(async () => {
      root.render(renderWords(false));
    });
    expect(allHandles.length).toBeGreaterThanOrEqual(4);
    await act(async () => {
      allHandles.forEach((h) => h.finish());
      await flushMicrotasks();
    });
    expect(box.getAttribute('data-shown')).toBe('false');

    await act(async () => {
      root.unmount();
    });
  });

  it('mounts and toggles under StrictMode without throwing when el.animate is missing', async () => {
    const { container } = installMinimalDom({ withAnimate: false });
    const root = createRoot(container as unknown as Element);

    await act(async () => {
      root.render(renderWords(false));
    });
    const box = container.children[0]!;
    expect(box.getAttribute('data-shown')).toBe('false');

    await act(async () => {
      root.render(renderWords(true));
    });
    expect(box.getAttribute('data-shown')).toBe('true');

    await act(async () => {
      root.render(renderWords(false));
    });
    expect(box.getAttribute('data-shown')).toBe('false');

    await act(async () => {
      root.unmount();
    });
  });
});
