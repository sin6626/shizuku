import { Search, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

import { Drop } from './Drop';

export interface NoticeProps {
  /** What the blank paper is waiting for. `drop` is reserved for "on public display". */
  readonly icon: LucideIcon | 'drop';
  readonly title: string;
  readonly hint?: ReactNode;
  /** One way forward, if there is one. */
  readonly action?: ReactNode;
  readonly testId: string;
}

/** Nothing to show, said once the answer is in: two sheets of photo paper, one sentence, one way forward. */
export function Notice({ icon: Glyph, title, hint, action, testId }: NoticeProps) {
  return (
    <section data-testid={testId} className="sz-notice">
      <div className="sz-notice-body">
        <div className="sz-blank-print" aria-hidden="true">
          <i />
          <i>
            {Glyph === 'drop' ? (
              <Drop size={20} />
            ) : (
              <Glyph size={30} strokeWidth={1.5} absoluteStrokeWidth />
            )}
          </i>
        </div>
        <h2>{title}</h2>
        {hint && <p>{hint}</p>}
        {action}
      </div>
    </section>
  );
}

export interface NoMatchNoticeProps {
  readonly title: string;
  readonly resetLabel: string;
  readonly onReset: () => void;
  readonly testId: string;
}

export function NoMatchNotice({ title, resetLabel, onReset, testId }: NoMatchNoticeProps) {
  return (
    <Notice
      icon={Search}
      title={title}
      testId={testId}
      action={
        <button type="button" onClick={onReset} data-testid="notice-action" className="sz-btn">
          {resetLabel}
        </button>
      }
    />
  );
}

export interface BareWallProps {
  readonly title: string;
  readonly action?: ReactNode;
}

/** A public wall before its first picture: the frames are hung, the pictures are not. */
export function BareWall({ title, action }: BareWallProps) {
  return (
    <section data-testid="public-empty-state" className="sz-notice sz-bare-wall">
      <div className="sz-notice-body">
        <div className="sz-frames" aria-hidden="true">
          <i />
          <i />
          <i />
        </div>
        <h2>{title}</h2>
        {action}
      </div>
    </section>
  );
}
