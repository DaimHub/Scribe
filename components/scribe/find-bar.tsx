"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useScribe } from "@/lib/store";
import { useT } from "@/lib/i18n";
import { Input } from "@/components/ui/input";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  ArrowDown01Icon,
  ArrowUp01Icon,
  Cancel01Icon,
  Search01Icon,
} from "@hugeicons/core-free-icons";
import { cn } from "@/lib/utils";
import {
  clearFind,
  findNext,
  findPrev,
  getFindSnapshot,
  researchFind,
  subscribeFind,
  updateFind,
} from "@/lib/find";

/**
 * Cmd+F find bar. A small overlay in the top-right of the app shell; the
 * actual searching, highlighting and navigation live in the custom engine in
 * `lib/find.ts` (which understands the virtualized transcript, CodeMirror
 * docs and textareas — Electron's native findInPage did not).
 *
 * The bar owns the query text and the match-case toggle; match counts come
 * back via the engine's snapshot subscription. The query intentionally
 * survives close/reopen (Chrome behavior) — reopening re-selects it.
 */
export function FindBar() {
  const open = useScribe((s) => s.findOpen);
  const focusTick = useScribe((s) => s.findFocusTick);
  const close = useScribe((s) => s.closeFind);
  // Re-run the search whenever the user swaps the visible view — section
  // change, meeting tab change, different meeting or doc — so the counter
  // never describes a DOM the user just navigated away from.
  const viewKey = useScribe(
    (s) =>
      `${s.activeSection}:${s.meetingTab}:${s.selectedId ?? ""}:${s.activeDocPath ?? ""}`,
  );

  const t = useT();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = useState("");
  const [matchCase, setMatchCase] = useState(false);
  const snap = useSyncExternalStore(subscribeFind, getFindSnapshot, getFindSnapshot);

  // Autofocus on open and re-focus when Cmd+F is pressed while already open.
  // Like Chrome, a non-collapsed page selection prefills the query.
  useEffect(() => {
    if (!open) return;
    let selectId = 0;
    const focusId = window.requestAnimationFrame(() => {
      const sel = window.getSelection();
      const text = sel && !sel.isCollapsed ? sel.toString().trim() : "";
      if (text && text.length <= 200 && !text.includes("\n")) {
        setQuery(text);
      }
      inputRef.current?.focus();
      // Select once React has applied the (possibly prefilled) value.
      selectId = window.requestAnimationFrame(() => {
        inputRef.current?.select();
      });
    });
    return () => {
      window.cancelAnimationFrame(focusId);
      window.cancelAnimationFrame(selectId);
    };
  }, [open, focusTick]);

  // Drive the engine. Typing is debounced engine-side; an empty query clears
  // instantly.
  useEffect(() => {
    if (!open) return;
    updateFind(query, { matchCase });
  }, [open, query, matchCase]);

  // View switches re-run against the freshly mounted DOM (late-mounting lazy
  // sections are caught by the engine's MutationObserver).
  useEffect(() => {
    if (!open) return;
    researchFind();
  }, [open, viewKey]);

  // Closing drops matches + highlights but keeps the query for reopen.
  useEffect(() => {
    if (open) return;
    clearFind();
  }, [open]);

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      if (e.shiftKey) findPrev();
      else findNext();
      return;
    }
    // Cmd+G / Shift+Cmd+G are handled by the global shortcut listener (they
    // work even when focus is elsewhere on the page).
  }

  if (!open) return null;

  const hasQuery = query.length > 0;
  const counterLabel = !hasQuery
    ? ""
    : snap.total === 0
      ? t("find.noMatches")
      : t("find.matches", { current: snap.current, total: snap.total });

  return (
    <div
      role="search"
      // Sits below the 48px topbar so it doesn't fight the Start Scribe
      // button and the traffic lights. Same right margin as the toasts.
      className="pointer-events-auto absolute right-4 top-16 z-50 flex w-[min(24rem,calc(100vw-2rem))] items-center gap-1 rounded-2xl border bg-card/95 p-1.5 pl-3 shadow-2xl ring-1 ring-black/5 backdrop-blur-md animate-in fade-in-0 slide-in-from-top-2 duration-150"
    >
      <HugeiconsIcon
        icon={Search01Icon}
        className="size-3.5 shrink-0 text-muted-foreground"
        aria-hidden
      />
      <Input
        ref={inputRef}
        type="text"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder={t("find.placeholder")}
        aria-label={t("find.placeholder")}
        className="h-8 flex-1 rounded-md border-0 bg-transparent px-0 text-sm shadow-none focus-visible:ring-0"
      />

      {hasQuery && (
        <span
          aria-live="polite"
          className={cn(
            "shrink-0 select-none whitespace-nowrap text-xs tabular-nums text-muted-foreground",
          )}
        >
          {counterLabel}
        </span>
      )}

      <button
        type="button"
        aria-pressed={matchCase}
        aria-label={t("find.matchCase")}
        title={t("find.matchCase")}
        onClick={() => setMatchCase((v) => !v)}
        className={cn(
          "inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[11px] font-semibold transition-colors",
          matchCase
            ? "bg-accent text-foreground"
            : "text-muted-foreground hover:bg-accent/60 hover:text-foreground",
        )}
      >
        Aa
      </button>

      <div className="flex shrink-0 items-center">
        <button
          type="button"
          aria-label={t("find.previous")}
          title={t("find.previous")}
          disabled={snap.total === 0}
          onClick={() => findPrev()}
          className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
        >
          <HugeiconsIcon icon={ArrowUp01Icon} className="size-3.5" />
        </button>
        <button
          type="button"
          aria-label={t("find.next")}
          title={t("find.next")}
          disabled={snap.total === 0}
          onClick={() => findNext()}
          className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
        >
          <HugeiconsIcon icon={ArrowDown01Icon} className="size-3.5" />
        </button>
        <button
          type="button"
          aria-label={t("find.close")}
          title={t("find.close")}
          onClick={close}
          className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <HugeiconsIcon icon={Cancel01Icon} className="size-3.5" />
        </button>
      </div>
    </div>
  );
}
