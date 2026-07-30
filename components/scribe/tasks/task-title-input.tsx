"use client";

import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";

/**
 * Title editor for a task. A task title is NOT a one-liner here — meeting
 * action items are routinely full paragraphs — so this is a textarea that
 * wraps and grows with its content (`field-sizing-content`) instead of a
 * single-line input that hides everything past the first few words.
 *
 * Enter commits (titles have no newlines), Escape cancels. The draft is owned
 * here and resyncs from `value` whenever the field is not focused, so an edit
 * landing from another window / the MCP is picked up without clobbering what
 * the user is typing.
 */
export function TaskTitleInput({
  value,
  onCommit,
  onCancel,
  autoFocus,
  placeholder,
  ariaLabel,
  className,
}: {
  value: string;
  /** Called with the trimmed text on Enter or on blur, only when changed. */
  onCommit: (next: string) => void;
  onCancel?: () => void;
  autoFocus?: boolean;
  placeholder?: string;
  ariaLabel?: string;
  className?: string;
}) {
  const [draft, setDraft] = useState(value);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (!focused) setDraft(value);
  }, [value, focused]);

  function commit() {
    const next = draft.trim();
    if (next && next !== value) onCommit(next);
    else setDraft(value);
  }

  return (
    <textarea
      rows={1}
      autoFocus={autoFocus}
      value={draft}
      aria-label={ariaLabel}
      placeholder={placeholder}
      onChange={(e) => setDraft(e.target.value)}
      onFocus={() => setFocused(true)}
      onBlur={() => {
        setFocused(false);
        commit();
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          e.currentTarget.blur();
        }
        if (e.key === "Escape") {
          // Cancel this edit only — don't let the key bubble up and close the
          // surrounding sheet in the same press.
          e.stopPropagation();
          setDraft(value);
          setFocused(false);
          onCancel?.();
          e.currentTarget.blur();
        }
      }}
      className={cn(
        "field-sizing-content w-full resize-none rounded-md border border-transparent bg-transparent px-2 py-1.5 text-[14px] leading-snug outline-none transition-colors",
        "hover:border-input focus-visible:border-ring focus-visible:bg-input/30 focus-visible:ring-[3px] focus-visible:ring-ring/50",
        "placeholder:text-muted-foreground",
        className,
      )}
    />
  );
}
