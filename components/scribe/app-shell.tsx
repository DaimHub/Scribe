"use client";

// Side-effect import: installs `window.scribe` when running in a plain browser —
// the real main process if `npm run dev` is up, else fixtures (dev only, no-op
// under Electron). Must stay above the imports below so the bridge exists before
// any of them reach for it. See lib/scribe-dev-bridge.ts.
import "@/lib/scribe-dev-bridge";

import { lazy, Suspense, useCallback, useEffect, useRef } from "react";
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import { ScribeSidebar } from "./sidebar";
import { WorkspaceView } from "./workspace-view";
import { TasksView } from "./tasks-view";
import { RecordingBar } from "./recording-bar";
import { TopBar } from "./top-bar";
import { CommandPalette } from "./command-palette";
import { ClaudeCodeHandoffDialog } from "./claude-code-handoff-dialog";
import { FindBar } from "./find-bar";
import { TerminalPanel } from "./terminal-panel";
import { DiffPanel } from "./diff-panel";
import { ViewErrorBoundary } from "./error-boundary";
import { useScribe, workspaceTabKey } from "@/lib/store";
import { findNext, findPrev } from "@/lib/find";
import {
  Icon,
  Cancel01Icon,
  DangerCircleIcon,
  UserCheckIcon,
} from "@/components/ui/icon";
import type { AutoLinkToastState } from "@/lib/store";
import { I18nProvider, useT } from "@/lib/i18n";
import { KbGitStatusProvider } from "@/lib/kb-git-status";

// CalendarView and SettingsView are large (calendar grid + ~1400 LoC of
// settings) and not on the meeting hot path. Lazy them out of the initial
// renderer bundle.
const CalendarView = lazy(() =>
  import("./calendar-view").then((m) => ({ default: m.CalendarView })),
);
const SettingsView = lazy(() =>
  import("./settings-view").then((m) => ({ default: m.SettingsView })),
);
const PeopleView = lazy(() =>
  import("./people-view").then((m) => ({ default: m.PeopleView })),
);
const GitDashboard = lazy(() =>
  import("./git-dashboard").then((m) => ({ default: m.GitDashboard })),
);

function LazyViewFallback() {
  const t = useT();
  return (
    <div className="flex flex-1 items-center justify-center text-xs text-muted-foreground">
      {t("view.loading")}
    </div>
  );
}

export function AppShell() {
  const init = useScribe((s) => s.init);
  const sidebarWidth = useScribe((s) => s.sidebarWidth);

  useEffect(() => {
    void init();
  }, [init]);

  // Sidebar is permanently open — user can resize but not hide. We control
  // `open` so nothing (Cmd+B in the shadcn primitive, mobile sheet, etc.) can
  // flip it. onOpenChange is a no-op for the same reason.
  const noop = useCallback(() => {}, []);

  return (
    <I18nProvider>
      <SidebarProvider
        open
        onOpenChange={noop}
        style={
          {
            "--sidebar-width": `${sidebarWidth}px`,
            "--sidebar-width-icon": "3rem",
          } as React.CSSProperties
        }
        className="h-screen w-screen overflow-hidden"
      >
        <AppShellInner />
      </SidebarProvider>
    </I18nProvider>
  );
}

function AppShellInner() {
  const error = useScribe((s) => s.error);
  const clearError = useScribe((s) => s.clearError);
  const activeSection = useScribe((s) => s.activeSection);
  const selectedId = useScribe((s) => s.selectedId);
  const activeTab = useScribe((s) => s.activeTab);
  const terminalOpen = useScribe((s) => s.terminalOpen);
  const diffPanelOpen = useScribe((s) => s.diffPanelOpen);
  // Reset the view error boundary per active tab (so a thrown doc/meeting tab
  // recovers on switch), falling back to the section + selection for non-tab
  // sections.
  const viewResetKey =
    activeSection === "meetings" && activeTab
      ? workspaceTabKey(activeTab)
      : `${activeSection}:${selectedId ?? ""}`;

  useGlobalShortcuts();
  useSmartAutoRefresh();

  return (
    <KbGitStatusProvider>
    <div className="relative flex h-full w-full">
      <ScribeSidebar />

      {/* data-find-root scopes Cmd+F to the page content (the sidebar and
          overlays are intentionally not searched — the top bar opts out with
          data-find-exclude). */}
      <SidebarInset
        data-find-root=""
        className="relative flex h-full min-w-0 flex-1 flex-col bg-background"
      >
        <TopBar />
        <ViewErrorBoundary label={activeSection} resetKey={viewResetKey}>
          {activeSection === "meetings" && <WorkspaceView />}
          {activeSection === "tasks" && <TasksView />}
          {activeSection === "calendar" && (
            <Suspense fallback={<LazyViewFallback />}>
              <CalendarView />
            </Suspense>
          )}
          {activeSection === "people" && (
            <Suspense fallback={<LazyViewFallback />}>
              <PeopleView />
            </Suspense>
          )}
          {activeSection === "git" && (
            <Suspense fallback={<LazyViewFallback />}>
              <GitDashboard />
            </Suspense>
          )}
          {activeSection === "settings" && (
            <Suspense fallback={<LazyViewFallback />}>
              <SettingsView />
            </Suspense>
          )}
        </ViewErrorBoundary>
      </SidebarInset>

      {/* The diff panel auto-follows the active workspace page, so it only makes
          sense in the meetings section (where its toggle lives). Gating the mount
          keeps it from stranding a stale page's diff over Settings/People/etc. */}
      {diffPanelOpen && activeSection === "meetings" && <DiffPanel />}
      {terminalOpen && <TerminalPanel />}

      <RecordingBar />
      <CommandPalette />
      {/* Store-driven, mounted once globally so it works from any view —
          Settings "Preview command", the meeting menu, or a Generate that
          routes to the "Claude copy" provider. */}
      <ClaudeCodeHandoffDialog />
      <FindBar />
      {error && <ErrorToast message={error} onDismiss={clearError} />}
      <AutoLinkToast />
      <PermissionNotices />
    </div>
    </KbGitStatusProvider>
  );
}

function NoticeCard({
  title,
  body,
  actionLabel,
  onAction,
  onDismiss,
  dismissLabel,
}: {
  title: string;
  body: string;
  actionLabel: string;
  onAction: () => void;
  onDismiss: () => void;
  dismissLabel: string;
}) {
  return (
    <div className="flex items-start gap-3 rounded-2xl border border-amber-500/30 bg-card/95 p-3 pr-2 shadow-2xl ring-1 ring-black/5 backdrop-blur-md">
      <div
        className="flex size-8 shrink-0 items-center justify-center rounded-full bg-amber-500/10 text-amber-600 dark:text-amber-400"
        aria-hidden
      >
        <Icon icon={DangerCircleIcon} className="size-4" />
      </div>

      <div className="min-w-0 flex-1 pt-0.5">
        <div className="text-sm font-semibold leading-tight text-foreground">
          {title}
        </div>
        <div className="mt-1 break-words text-xs leading-snug text-muted-foreground">
          {body}
        </div>
        <button
          type="button"
          onClick={onAction}
          className="mt-1.5 text-xs font-medium text-primary underline-offset-2 hover:underline"
        >
          {actionLabel}
        </button>
      </div>

      <button
        type="button"
        onClick={onDismiss}
        aria-label={dismissLabel}
        className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
      >
        <Icon icon={Cancel01Icon} className="size-3.5" />
      </button>
    </div>
  );
}

// Permission notices (mic / system audio) stack in one column so they never
// overlap — after an ad-hoc rebuild BOTH macOS grants reset, so both can show
// at once. Mic comes first (your own voice matters most). top-32 sits below the
// error/auto-link toasts.
function PermissionNotices() {
  const t = useT();
  const micShow = useScribe((s) => s.micUnavailableNotice);
  const dismissMic = useScribe((s) => s.dismissMicNotice);
  const openMic = useScribe((s) => s.openMicrophoneSettings);
  const sysShow = useScribe((s) => s.systemAudioNotice);
  const dismissSys = useScribe((s) => s.dismissSystemAudioNotice);
  const openSys = useScribe((s) => s.openScreenRecordingSettings);
  if (!micShow && !sysShow) return null;
  return (
    <div className="pointer-events-auto absolute right-4 top-32 z-50 flex w-[min(28rem,calc(100vw-2rem))] flex-col gap-3 duration-150 animate-in fade-in-0 slide-in-from-top-2">
      {micShow && (
        <div role="status" aria-live="polite">
          <NoticeCard
            title={t("toast.micUnavailableTitle")}
            body={t("toast.micUnavailableBody")}
            actionLabel={t("toast.openMicSettings")}
            onAction={openMic}
            onDismiss={dismissMic}
            dismissLabel={t("common.dismiss")}
          />
        </div>
      )}
      {sysShow && (
        <div role="status" aria-live="polite">
          <NoticeCard
            title={t("toast.systemAudioTitle")}
            body={t("toast.systemAudioBody")}
            actionLabel={t("toast.openScreenSettings")}
            onAction={openSys}
            onDismiss={dismissSys}
            dismissLabel={t("common.dismiss")}
          />
        </div>
      )}
    </div>
  );
}

function AutoLinkToast() {
  const toast = useScribe((s) => s.autoLinkToast);
  const dismiss = useScribe((s) => s.dismissAutoLinkToast);
  const selectMeeting = useScribe((s) => s.selectMeeting);
  const setActiveSection = useScribe((s) => s.setActiveSection);
  if (!toast || toast.autoLinked.length === 0) return null;
  function onReview() {
    if (!toast) return;
    // Jump to the meeting and open the People view alongside, so the user can
    // confirm or correct the auto-link in either context.
    void selectMeeting(toast.meetingId);
    setActiveSection("people");
    dismiss();
  }
  return <AutoLinkToastView toast={toast} onDismiss={dismiss} onReview={onReview} />;
}

const AUTO_LINK_TOAST_TIMEOUT_MS = 8000;

function AutoLinkToastView({
  toast,
  onDismiss,
  onReview,
}: {
  toast: AutoLinkToastState;
  onDismiss: () => void;
  onReview: () => void;
}) {
  const t = useT();
  const timerRef = useRef<number | null>(null);
  const clear = useCallback(() => {
    if (timerRef.current != null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);
  const arm = useCallback(() => {
    clear();
    timerRef.current = window.setTimeout(onDismiss, AUTO_LINK_TOAST_TIMEOUT_MS);
  }, [clear, onDismiss]);
  useEffect(() => {
    arm();
    return clear;
  }, [arm, clear, toast]);

  const names = toast.autoLinked.map((a) => a.displayName);
  const namesText =
    names.length <= 2
      ? names.join(", ")
      : `${names.slice(0, 2).join(", ")} +${names.length - 2}`;
  const headline =
    toast.autoLinked.length === 1
      ? t("toast.autoLinkedOne")
      : t("toast.autoLinkedMany", { count: toast.autoLinked.length });
  const reviewSuffix =
    toast.needsReviewCount > 0
      ? toast.needsReviewCount === 1
        ? t("toast.needsReviewSuffixOne")
        : t("toast.needsReviewSuffix", { count: toast.needsReviewCount })
      : "";
  return (
    <div
      role="status"
      aria-live="polite"
      onMouseEnter={clear}
      onMouseLeave={arm}
      onFocus={clear}
      onBlur={arm}
      className="pointer-events-auto absolute right-4 top-16 z-50 w-[min(28rem,calc(100vw-2rem))] animate-in fade-in-0 slide-in-from-top-2 duration-150"
    >
      <div className="flex items-start gap-3 rounded-2xl border bg-card/95 p-3 pr-2 shadow-2xl ring-1 ring-black/5 backdrop-blur-md">
        <div
          className="flex size-8 shrink-0 items-center justify-center rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
          aria-hidden
        >
          <Icon icon={UserCheckIcon} className="size-4" />
        </div>

        <div className="min-w-0 flex-1 pt-0.5">
          <div className="text-sm font-semibold leading-tight text-foreground">
            {headline}
            {reviewSuffix}
          </div>
          <div className="mt-1 break-words text-xs leading-snug text-muted-foreground">
            {t("toast.autoLinkedDetail", { names: namesText })}
          </div>
          <button
            type="button"
            onClick={onReview}
            className="mt-1.5 text-xs font-medium text-primary underline-offset-2 hover:underline"
          >
            {t("toast.reviewInPeople")}
          </button>
        </div>

        <button
          type="button"
          onClick={onDismiss}
          aria-label={t("common.dismiss")}
          className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <Icon icon={Cancel01Icon} className="size-3.5" />
        </button>
      </div>
    </div>
  );
}

/**
 * "Smart resync" — refresh the active view whenever the Scribe window regains
 * focus or the document becomes visible again. Covers the common case where
 * the user switched to another app (Cursor, Claude Code, the MCP tool) to
 * mutate Scribe's data and then comes back expecting to see the change,
 * without having to hit the refresh button by hand.
 *
 * Guards:
 *   - Throttled to once per 10s so focus storms (alt-tab dance) don't pile
 *     up redundant DB reads.
 *   - Skipped while a recording is in progress (selectMeeting would clobber
 *     the live `detail` mid-capture).
 *   - Skipped if a refresh is already in flight (refreshActiveView early-
 *     returns anyway; checked here too to avoid mutating the throttle clock
 *     for a call we know is a no-op).
 *   - Skipped while the document is hidden — visibilitychange fires once
 *     when the user comes back, which is the moment we actually want.
 */
const SMART_REFRESH_THROTTLE_MS = 10_000;

function useSmartAutoRefresh() {
  const refresh = useScribe((s) => s.refreshActiveView);
  useEffect(() => {
    let lastAt = 0;
    const maybeRefresh = () => {
      if (typeof document !== "undefined" && document.hidden) return;
      const st = useScribe.getState();
      if (st.recording.kind === "recording" || st.refreshing) return;
      const now = Date.now();
      if (now - lastAt < SMART_REFRESH_THROTTLE_MS) return;
      lastAt = now;
      void refresh();
    };
    const onFocus = () => maybeRefresh();
    const onVisibility = () => {
      if (!document.hidden) maybeRefresh();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [refresh]);
}

function useGlobalShortcuts() {
  useEffect(() => {
    function isTypingTarget(el: EventTarget | null): boolean {
      if (!(el instanceof HTMLElement)) return false;
      if (el.isContentEditable) return true;
      const tag = el.tagName;
      return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
    }

    function onKey(e: KeyboardEvent) {
      // A dialog (base-ui handles Escape on document, before window) or other
      // handler already consumed this key.
      if (e.defaultPrevented) return;
      const mod = e.metaKey || e.ctrlKey;
      const s = useScribe.getState();

      // Esc dismisses an error toast even if focus is in an input.
      if (e.key === "Escape" && s.error) {
        e.preventDefault();
        s.clearError();
        return;
      }

      // Esc closes the find bar from anywhere on the page (Chrome behavior),
      // not just while its input has focus.
      if (e.key === "Escape" && s.findOpen && !s.paletteOpen) {
        e.preventDefault();
        s.closeFind();
        return;
      }

      // Cmd/Ctrl+K toggles the command palette — even when an input has
      // focus, so it works while typing in the meeting title, tag chip, etc.
      if (mod && !e.shiftKey && !e.altKey && (e.key === "k" || e.key === "K")) {
        e.preventDefault();
        s.togglePalette();
        return;
      }

      // Cmd/Ctrl+F opens (or refocuses) the find-in-page bar. Like Cmd+K it
      // bypasses isTypingTarget so the user can trigger it while the title
      // input or a transcript edit field has focus.
      if (mod && !e.shiftKey && !e.altKey && (e.key === "f" || e.key === "F")) {
        e.preventDefault();
        s.openFind();
        return;
      }

      // Cmd+G / Shift+Cmd+G cycle matches while the find bar is open — also
      // from inside inputs (Chrome behavior), including the find input itself.
      if (s.findOpen && mod && !e.altKey && (e.key === "g" || e.key === "G")) {
        e.preventDefault();
        if (e.shiftKey) findPrev();
        else findNext();
        return;
      }

      if (isTypingTarget(e.target)) return;

      // Cmd+Shift+R toggles recording (Cmd+R is reserved for reload).
      if (mod && e.shiftKey && (e.key === "R" || e.key === "r")) {
        e.preventDefault();
        if (s.recording.kind === "recording") void s.stopRecording();
        else if (s.recording.kind === "idle") void s.startRecording();
        return;
      }

      // Cmd+1/2/3 cycles the meeting sub-tabs (only when a meeting tab is the
      // active workspace tab — a doc tab has no sub-tabs).
      if (mod && !e.shiftKey && !e.altKey && s.activeTab?.kind === "meeting") {
        if (e.key === "1") {
          e.preventDefault();
          s.setMeetingTab("summary");
          return;
        }
        if (e.key === "2") {
          e.preventDefault();
          s.setMeetingTab("transcript");
          return;
        }
        if (e.key === "3") {
          e.preventDefault();
          s.setMeetingTab("tasks");
          return;
        }
      }
    }

    // capture: true runs before bubble-phase handlers (including Chromium's
    // built-in Cmd+1..9 tab-switch interceptor and any focused element that
    // might preventDefault on the bubble phase, e.g. the <audio> control).
    window.addEventListener("keydown", onKey, { capture: true });
    return () =>
      window.removeEventListener("keydown", onKey, { capture: true });
  }, []);
}

const ERROR_TOAST_TIMEOUT_MS = 6000;

function ErrorToast({
  message,
  onDismiss,
}: {
  message: string;
  onDismiss: () => void;
}) {
  const t = useT();
  const timerRef = useRef<number | null>(null);

  const clear = useCallback(() => {
    if (timerRef.current != null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const arm = useCallback(() => {
    clear();
    timerRef.current = window.setTimeout(onDismiss, ERROR_TOAST_TIMEOUT_MS);
  }, [clear, onDismiss]);

  useEffect(() => {
    arm();
    return clear;
  }, [arm, clear, message]);

  return (
    <div
      role="alert"
      aria-live="assertive"
      onMouseEnter={clear}
      onMouseLeave={arm}
      onFocus={clear}
      onBlur={arm}
      // top-16 clears the 48px topbar so the Start Scribe button stays
      // clickable and the toast text isn't clipped behind it.
      className="pointer-events-auto absolute right-4 top-16 z-50 w-[min(28rem,calc(100vw-2rem))] animate-in fade-in-0 slide-in-from-top-2 duration-150"
    >
      <div className="flex items-start gap-3 rounded-2xl border border-destructive/30 bg-card/95 p-3 pr-2 shadow-2xl ring-1 ring-black/5 backdrop-blur-md">
        <div
          className="flex size-8 shrink-0 items-center justify-center rounded-full bg-destructive/10 text-destructive"
          aria-hidden
        >
          <Icon icon={DangerCircleIcon} className="size-4" />
        </div>

        <div className="min-w-0 flex-1 pt-0.5">
          <div className="text-sm font-semibold leading-tight text-foreground">
            {t("toast.errorTitle")}
          </div>
          <div className="mt-1 break-words text-xs leading-snug text-muted-foreground">
            {message}
          </div>
        </div>

        <button
          type="button"
          onClick={onDismiss}
          aria-label={t("toast.dismissError")}
          className="inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <Icon icon={Cancel01Icon} className="size-3.5" />
        </button>
      </div>
    </div>
  );
}
