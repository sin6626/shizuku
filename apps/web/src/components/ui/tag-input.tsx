import { X } from 'kubai-icons-react/line';
import { AnimatePresence, motion } from 'motion/react';
import { forwardRef } from 'react';

import { parseTagInput } from '../../lib/admin-helpers';
import { SPRINGS, springOrFade, useReducedMotionFlag } from '../../lib/motion';
import { Icon } from '../Icon';

export interface TagInputProps {
  readonly tags: readonly string[];
  /** What is typed but not yet a chip. */
  readonly draft: string;
  readonly onChange: (tags: string[], draft: string) => void;
  readonly placeholder?: string;
  readonly testId?: string;
  readonly label: string;
}

/**
 * Tags turn into chips as they are finished (comma, space or Enter). Backspace in an empty field
 * takes the last chip back into the field. Enter on an empty field submits the form around it.
 */
export const TagInput = forwardRef<HTMLInputElement, TagInputProps>(function TagInput(
  { tags, draft, onChange, placeholder, testId, label },
  ref,
) {
  const reduced = useReducedMotionFlag();
  const commit = (text: string) => onChange(withDraft(tags, text), '');

  return (
    <div className="sz-tag-field">
      <AnimatePresence initial={false}>
        {tags.map((tag) => (
          <motion.span
            key={tag}
            layout
            className="sz-chip"
            initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.6 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.6 }}
            transition={springOrFade(SPRINGS.pop, reduced)}
          >
            #{tag}
            <button
              type="button"
              aria-label={`去掉标签 ${tag}`}
              onClick={() => onChange(tags.filter((entry) => entry !== tag), draft)}
            >
              <Icon icon={X} size={12} strokeWidth={2} />
            </button>
          </motion.span>
        ))}
      </AnimatePresence>
      <input
        ref={ref}
        type="text"
        value={draft}
        aria-label={label}
        placeholder={tags.length === 0 ? placeholder : undefined}
        data-testid={testId}
        onChange={(event) => {
          const next = event.target.value;
          // While an input method is still composing, a space only picks a syllable
          const composing = (event.nativeEvent as InputEvent).isComposing;
          if (!composing && /[,，\s]$/.test(next)) {
            commit(next);
          } else {
            onChange([...tags], next);
          }
        }}
        onBlur={() => draft && commit(draft)}
        onKeyDown={(event) => {
          const composing = event.nativeEvent.isComposing || event.keyCode === 229;
          if (composing) {
            return;
          }
          if (event.key === 'Enter' && draft.trim()) {
            event.preventDefault();
            commit(draft);
          } else if (event.key === 'Backspace' && !draft && tags.length > 0) {
            event.preventDefault();
            onChange(tags.slice(0, -1), tags[tags.length - 1] ?? '');
          }
        }}
      />
    </div>
  );
});

/** Chips plus whatever is still being typed: what a submit should send. */
export function withDraft(tags: readonly string[], draft: string): string[] {
  return [...new Set([...tags, ...parseTagInput(draft)])];
}
