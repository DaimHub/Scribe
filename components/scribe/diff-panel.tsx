"use client";

import { useEffect, useMemo, useState } from "react";
import { useScribe } from "@/lib/store";
import { useT } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  Cancel01Icon,
  GitCommitIcon,
  Note01Icon,
  SourceCodeIcon,
} from "@hugeicons/core-free-icons";
import type { KbDiff } from "@/lib/scribe-global";
import {
  GitStatusBadge,
  useKbGitStatusCtx,
  type GitState,
  type GitStatusKind,
} from "@/lib/kb-git-status";
import { DiffView } from "./diff-view";

function fileLabel(p: string): string {
  return p.split("/").pop()?.replace(/\.(md|markdown)$/i, "") ?? p;
}

type DiffTarget = {
  /** "doc" tab → a markdown file; "meeting" tab → that meeting's note. */
  kind: "doc" | "meeting";
  /** Display name for the page (file/note title). */
  label: string;
  /** Plain-language versioning state, for the empty states. */
  state: GitState;
  /** Repo-relative path to diff (undefined → nothing changed to diff). */
  rel: string | undefined;
  /** One-letter status badge, present only when `state` is "changed". */
  status: GitStatusKind | undefined;
};

/**
 * Per-page git diff side-panel (right). Auto-follows the active workspace page
 * and shows its uncommitted diff (vs HEAD) using the same colored renderer as
 * the Versioning dashboard. Read-only — to stage/commit, use the Versioning
 * view (perso/ notes never appear here; they're gitignored → "local"). The diff
 * re-fetches on the `tree:invalidated` broadcast (edit / move / commit / pull).
 */
export function DiffPanel() {
  const t = useT();
  const closeDiffPanel = useScribe((s) => s.closeDiffPanel);
  const activeTab = useScribe((s) => s.activeTab);
  const meetings = useScribe((s) => s.meetings);
  const detailTitle = useScribe((s) => s.detail?.meeting.title);
  const selectedId = useScribe((s) => s.selectedId);
  const git = useKbGitStatusCtx();

  const target = useMemo<DiffTarget | null>(() => {
    if (!activeTab) return null;
    if (activeTab.kind === "doc") {
      const abs = activeTab.path;
      const state = git.fileState(abs);
      return {
        kind: "doc",
        label: fileLabel(abs),
        state,
        rel: git.relFor(abs),
        status: state.kind === "changed" ? state.status : undefined,
      };
    }
    // meeting tab → diff the meeting's note, matched by id8. Use the
    // visibility-aware meetingState (same source the header badge uses) so a
    // perso (gitignored) note reads "local", not a misleading "clean".
    const id = activeTab.id;
    const row = meetings.find((m) => m.id === id);
    const status = git.meetingStatus(id);
    const state = git.meetingState(id, row?.visibility ?? "company");
    const label =
      (selectedId === id ? detailTitle : undefined) ?? row?.title ?? "…";
    return {
      kind: "meeting",
      label,
      state,
      rel: git.meetingRelPath(id),
      status,
    };
  }, [activeTab, git, meetings, detailTitle, selectedId]);

  const rel = target?.rel;
  // Tag the fetched diff with the rel it belongs to, so switching pages shows
  // the loading placeholder (derived below) instead of the previous page's diff
  // — without a synchronous reset inside the effect.
  const [loaded, setLoaded] = useState<{ rel: string; diff: KbDiff }>();

  useEffect(() => {
    if (!rel || typeof window.scribe?.llm?.kbFileDiff !== "function") return;
    let alive = true;
    const load = () =>
      void window.scribe.llm
        .kbFileDiff(rel)
        .then((d) => alive && setLoaded({ rel, diff: d }))
        .catch(
          () =>
            alive && setLoaded({ rel, diff: { untracked: false, text: "" } }),
        );
    load();
    const off = window.scribe.tree.onInvalidated(load);
    return () => {
      alive = false;
      off?.();
    };
  }, [rel]);

  // Loading (null) until the diff for the *current* rel has arrived.
  const diff = rel && loaded?.rel === rel ? loaded.diff : null;

  return (
    <div
      data-find-root=""
      className="flex h-full w-[440px] shrink-0 flex-col border-l bg-background"
    >
      <div className="flex flex-col gap-1 border-b px-3 py-2">
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-xs font-semibold tracking-tight">
            <HugeiconsIcon
              icon={GitCommitIcon}
              className="size-3.5 text-muted-foreground"
            />
            {t("git.changes")}
          </span>
          <Button
            size="icon-sm"
            variant="ghost"
            onClick={() => closeDiffPanel()}
            aria-label={t("diff.close")}
            title={t("diff.close")}
          >
            <HugeiconsIcon icon={Cancel01Icon} className="size-3.5" />
          </Button>
        </div>
        {target && (
          <div className="flex min-w-0 items-center gap-1.5">
            <HugeiconsIcon
              icon={target.kind === "doc" ? SourceCodeIcon : Note01Icon}
              className="size-3 shrink-0 opacity-70"
            />
            <span
              className="truncate text-[11px] text-muted-foreground"
              title={target.label}
            >
              {target.label}
            </span>
            {target.status && <GitStatusBadge status={target.status} />}
          </div>
        )}
      </div>

      <DiffBody target={target} diff={diff} />
    </div>
  );
}

function DiffBody({
  target,
  diff,
}: {
  target: DiffTarget | null;
  diff: KbDiff | null;
}) {
  const t = useT();

  const empty = (msg: string) => (
    <div className="flex h-full items-center justify-center px-6 text-center text-xs text-muted-foreground">
      {msg}
    </div>
  );

  if (!target) return empty(t("diff.noPage"));
  if (target.state.kind === "none") return empty(t("diff.notVersioned"));
  if (target.state.kind === "local") return empty(t("diff.local"));
  if (target.state.kind === "clean" || !target.rel)
    return empty(t("diff.clean"));

  return (
    <div className="flex min-h-0 flex-1 flex-col p-2">
      <DiffView diff={diff} className="min-h-0 flex-1" />
    </div>
  );
}
