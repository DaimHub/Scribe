"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useT } from "@/lib/i18n";
import { useScribe } from "@/lib/store";
import { cn } from "@/lib/utils";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  Doc01Icon,
  Folder01Icon,
  FolderLibraryIcon,
  GitBranchIcon,
  GitCommitIcon,
  Mic01Icon,
} from "@hugeicons/core-free-icons";
import type {
  CompanyKbStatus,
  KbChange,
  KbDiff,
  KbEntry,
  MeetingRow,
} from "@/lib/scribe-global";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useKbMove, type KbSection } from "@/lib/kb-dnd";
import { useKbCrossSectionMove } from "@/components/scribe/kb-cross-section-dialog";
import {
  GitStatusBadge,
  gitStatusClass,
  useKbGitStatusCtx,
} from "@/lib/kb-git-status";
import { TreeView } from "@/components/ui/tree-view";
import {
  buildKbTreeData,
  resolveKbDrop,
  type KbItemMeta,
  type KbTreeSnapshot,
} from "@/lib/kb-tree-data";
import { DiffView } from "./diff-view";

type Commit = {
  repo: "company" | "personal";
  hash: string;
  date_ms: number;
  author: string;
  message: string;
};

/**
 * Top-level "Git" view (sidebar nav, below Personnes): the versioning hub for
 * the file-native KB — company-repo sync status + actions, the company/private
 * structure with its reference docs, and recent commit activity across both
 * repos. Meetings live in the RÉUNIONS tree (not duplicated here).
 */
export function GitDashboard() {
  const t = useT();
  const openDoc = useScribe((s) => s.openDoc);
  const meetings = useScribe((s) => s.meetings);
  const selectMeeting = useScribe((s) => s.selectMeeting);
  const git = useKbGitStatusCtx();
  const handleMove = useKbMove();
  const { requestCross, crossDialog } = useKbCrossSectionMove();
  // Wrap the raw move with the Perso↔Team confirmation; `to` is the drop
  // target's section. Same-section moves skip the prompt.
  const moveEntry = (
    src: string,
    destDir: string,
    from: KbSection,
    to: KbSection,
  ) => requestCross(from, to, () => handleMove(src, destDir));
  const openInApp = (path?: string) => {
    if (path) openDoc(path);
  };
  const [status, setStatus] = useState<CompanyKbStatus | null>(null);
  const [entries, setEntries] = useState<{
    company: KbEntry[];
    personal: KbEntry[];
  } | null>(null);
  const [tree, setTree] = useState<KbTreeSnapshot | null>(null);
  const [commits, setCommits] = useState<Commit[] | null>(null);

  const reload = useCallback(() => {
    void window.scribe.llm
      .getCompanyKbStatus()
      .then(setStatus)
      .catch(() => undefined);
    void window.scribe.llm
      .listKbEntries()
      .then(setEntries)
      .catch(() => undefined);
    void window.scribe.llm
      .listKbTree()
      .then(setTree)
      .catch(() => undefined);
    void window.scribe.llm
      .recentKbCommits()
      .then(setCommits)
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    reload();
    const off = window.scribe.tree.onInvalidated(reload);
    return () => off?.();
  }, [reload]);

  // The meetings whose note is actually materialized in a repo (tracked by git)
  // — the ids the KB index lists as meeting notes for that section. We pull
  // title/kb_folder from the store and merge them into their folders, so the Git
  // view mirrors the committed notes (not every diarized-but-unwritten one).
  const labels = useMemo(
    () => ({
      company: t("kbSection.company"),
      personal: t("kbSection.personal"),
    }),
    [t],
  );
  const { items, meta } = useMemo(() => {
    const noted = (repo: "company" | "personal"): MeetingRow[] => {
      const ids = new Set(
        (entries?.[repo] ?? [])
          .filter((e) => e.kind === "meeting" && e.meetingId)
          .map((e) => e.meetingId as string),
      );
      return meetings.filter((m) => ids.has(m.id));
    };
    return buildKbTreeData(tree, noted("company"), noted("personal"), labels, {
      // Collapsed by default; auto-open only folders containing an uncommitted
      // change (recursive, so every ancestor on the path to a change opens too).
      shouldExpandFolder: (abs) => git.folderHasChange(abs),
      meetingsDraggable: false,
    });
  }, [tree, entries, meetings, labels, git]);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-10 pb-16 pt-8">
      <header className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h2 className="text-2xl font-bold tracking-tight">{t("git.title")}</h2>
          <p className="text-sm text-muted-foreground">{t("git.subtitle")}</p>
        </div>
      </header>

      <section className="flex flex-col gap-2 rounded-xl border bg-card p-5">
        <h3 className="text-sm font-semibold tracking-tight">
          {t("git.companyRepo")}
        </h3>
        {status?.configured ? (
          <>
            <div className="break-all font-mono text-xs text-muted-foreground">
              {status.companyPath}
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
              {status.branch && <span>{status.branch}</span>}
              <span>
                ↑{status.ahead} ↓{status.behind}
              </span>
              {status.dirty && (
                <span>{t("settings.ai.companyKb.localChanges")}</span>
              )}
              {status.conflicted.length > 0 && (
                <span className="text-destructive">
                  {t("settings.ai.companyKb.conflict")}
                </span>
              )}
              {status.lastPullMs && (
                <span>
                  {t("settings.ai.companyKb.lastSync")}{" "}
                  {new Date(status.lastPullMs).toLocaleString()}
                </span>
              )}
            </div>
            {status.lastError && (
              <div className="text-xs text-destructive">{status.lastError}</div>
            )}
          </>
        ) : (
          <p className="text-xs text-muted-foreground">
            {t("settings.ai.companyKb.notConfigured")}
          </p>
        )}
      </section>

      <KbSourceControl status={status} reload={reload} />

      <section className="flex flex-col gap-3">
        <h3 className="text-sm font-semibold tracking-tight">
          {t("git.structure")}
        </h3>
        <div className="rounded-lg border p-1.5">
          <TreeView
            data={items}
            onSelectChange={(item) => {
              const m = item && meta.get(item.id);
              if (m?.kind === "file") openInApp(m.node.path);
              else if (m?.kind === "meeting") selectMeeting(m.meeting.id);
            }}
            onDocumentDrag={(source, target) => {
              const r = resolveKbDrop(source, target, meta);
              if (r?.type === "entry")
                moveEntry(r.src, r.destDir, r.fromSection, r.toSection);
            }}
            renderItem={({ item }) => {
              const m = meta.get(item.id);
              return m ? <GitTreeRow meta={m} /> : null;
            }}
          />
        </div>
      </section>

      <section className="flex flex-col gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold tracking-tight">
          <HugeiconsIcon
            icon={GitBranchIcon}
            className="size-4 text-muted-foreground"
          />
          {t("git.activity")}
        </h3>
        {commits === null ? (
          <div className="px-1 py-2 text-xs text-muted-foreground">…</div>
        ) : commits.length === 0 ? (
          <div className="px-1 py-2 text-xs text-muted-foreground">
            {t("git.noCommits")}
          </div>
        ) : (
          <ul className="flex flex-col">
            {commits.map((c) => (
              <li
                key={c.hash}
                className="flex items-start gap-2.5 border-b py-2.5 text-sm last:border-b-0"
              >
                <HugeiconsIcon
                  icon={GitCommitIcon}
                  className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
                />
                <div className="flex min-w-0 flex-col">
                  <span className="truncate">{c.message}</span>
                  <span className="font-mono text-[11px] text-muted-foreground">
                    {c.repo === "company"
                      ? t("kbSection.company")
                      : t("kbSection.personal")}{" "}
                    · {c.author} · {new Date(c.date_ms).toLocaleString()} ·{" "}
                    {c.hash.slice(0, 7)}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
      {crossDialog}
      </div>
    </div>
  );
}

/** One row of the Git view's KB structure tree, rendered by <TreeView>: a
 *  section header, a folder, a Markdown file, or a meeting note. Files/notes
 *  carry a VS Code-style git-status tint + badge; folders show a change dot.
 *  Selection, expand/collapse, and drag are handled by <TreeView>. */
function GitTreeRow({ meta }: { meta: KbItemMeta }) {
  const t = useT();
  const git = useKbGitStatusCtx();

  if (meta.kind === "section") {
    const changeN = meta.root ? git.folderChangeCount(meta.root) : 0;
    return (
      <>
        <HugeiconsIcon
          icon={FolderLibraryIcon}
          className="size-4 shrink-0 text-muted-foreground"
        />
        <span className="font-medium">{meta.label}</span>
        {changeN > 0 && (
          <span
            title={t("git.changes")}
            className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500/15 px-1 text-[10px] font-semibold tabular-nums text-amber-600 dark:text-amber-400"
          >
            {changeN}
          </span>
        )}
        <span className="ml-1 text-xs font-normal text-muted-foreground">
          · {meta.meetingCount} {t("git.meetings")} · {meta.fileCount}{" "}
          {t("git.docs")}
        </span>
      </>
    );
  }

  if (meta.kind === "dir") {
    const changed = git.folderHasChange(meta.node.path);
    return (
      <>
        <HugeiconsIcon
          icon={Folder01Icon}
          className="size-3.5 shrink-0 text-muted-foreground"
        />
        <span className="flex-1 truncate font-medium">{meta.node.name}</span>
        {changed && (
          <span
            title={t("git.changes")}
            className="size-1.5 shrink-0 rounded-full bg-amber-500"
          />
        )}
        <span className="text-[11px] font-normal text-muted-foreground">
          {meta.childCount}
        </span>
      </>
    );
  }

  if (meta.kind === "file") {
    const fileSt = git.pathStatus(meta.node.path);
    return (
      <>
        <HugeiconsIcon
          icon={Doc01Icon}
          className="size-3.5 shrink-0 opacity-70"
        />
        <span
          className={cn(
            "flex-1 truncate text-muted-foreground",
            fileSt && gitStatusClass(fileSt),
          )}
        >
          {meta.node.name}
        </span>
        {fileSt && <GitStatusBadge status={fileSt} />}
      </>
    );
  }

  // meta.kind === "meeting"
  const st = git.meetingStatus(meta.meeting.id);
  return (
    <>
      <HugeiconsIcon icon={Mic01Icon} className="size-3.5 shrink-0 opacity-70" />
      <span
        className={cn(
          "flex-1 truncate text-muted-foreground",
          st && gitStatusClass(st),
        )}
      >
        {meta.meeting.title}
      </span>
      {st && <GitStatusBadge status={st} />}
    </>
  );
}

/** Status letter + color for a changed file (GitHub-ish). */
const CHANGE_BADGE: Record<KbChange["status"], { letter: string; cls: string }> =
  {
    modified: { letter: "M", cls: "text-amber-600 dark:text-amber-400" },
    added: { letter: "A", cls: "text-emerald-600 dark:text-emerald-400" },
    deleted: { letter: "D", cls: "text-red-600 dark:text-red-400" },
    renamed: { letter: "R", cls: "text-sky-600 dark:text-sky-400" },
    untracked: { letter: "U", cls: "text-emerald-600 dark:text-emerald-400" },
    conflicted: { letter: "!", cls: "text-destructive" },
  };

/** Map a guard-railed git-write error code to a user-facing message. */
function gitErrText(
  t: ReturnType<typeof useT>,
  res: { error?: string; message?: string },
): string {
  if (res.error === "no-message") return t("git.errNoMessage");
  if (res.error === "no-files") return t("git.errNoFiles");
  if (res.error === "not-a-repo") return t("git.errNotRepo");
  if (res.error === "conflict") return t("git.pullConflict");
  return res.message || t("git.errGeneric");
}

/**
 * VS Code-style source-control panel for the company repo: review changed
 * files, stage a selection, commit, and push/pull. Every git write is an
 * explicit user action — never automatic, never `git add -A`. perso/ notes
 * never appear here (gitignored). Hidden when no company git repo is set.
 */
function KbSourceControl({
  status,
  reload,
}: {
  status: CompanyKbStatus | null;
  reload: () => void;
}) {
  const t = useT();
  const reportError = useScribe((s) => s.reportError);
  const [changes, setChanges] = useState<KbChange[] | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  // Per-file diff visibility. `expandAll` opens every changed file's diff at
  // once (the global review); `openPaths` tracks individually-opened files when
  // not expanded. `reloadTick` advances on every change reload so the open
  // diffs refetch after an edit/move/commit.
  const [expandAll, setExpandAll] = useState(false);
  const [openPaths, setOpenPaths] = useState<Set<string>>(new Set());
  const [reloadTick, setReloadTick] = useState(0);

  const loadChanges = useCallback(() => {
    void window.scribe.llm
      .listKbChanges()
      .then((c) => {
        setChanges(c);
        setReloadTick((n) => n + 1);
        // Drop any selected paths that are no longer changed (e.g. committed).
        setSelected((sel) => {
          const present = new Set(c.map((x) => x.path));
          return new Set([...sel].filter((p) => present.has(p)));
        });
      })
      .catch(() => setChanges([]));
  }, []);

  useEffect(() => {
    loadChanges();
    const off = window.scribe.tree.onInvalidated(loadChanges);
    return () => off?.();
  }, [loadChanges]);

  // No git repo → nothing to version (the status card above explains config).
  if (!status?.cloned) return null;

  const list = changes ?? [];
  const canCommit = selected.size > 0 && message.trim().length > 0 && !busy;
  const allSelected = list.length > 0 && selected.size === list.length;

  const toggle = (p: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(p)) n.delete(p);
      else n.add(p);
      return n;
    });
  const toggleAll = () =>
    setSelected(allSelected ? new Set() : new Set(list.map((c) => c.path)));

  const toggleOpen = (p: string) =>
    setOpenPaths((s) => {
      const n = new Set(s);
      if (n.has(p)) n.delete(p);
      else n.add(p);
      return n;
    });
  // Global "see everything" toggle: open all diffs, or collapse them all.
  const toggleExpandAll = () => {
    setExpandAll((v) => !v);
    setOpenPaths(new Set());
  };

  const doCommit = async () => {
    if (!canCommit) return;
    setBusy(true);
    const res = await window.scribe.llm.commitKb([...selected], message.trim());
    setBusy(false);
    if (!res.ok) {
      reportError(gitErrText(t, res));
      return;
    }
    setMessage("");
    setSelected(new Set());
    setOpenPaths(new Set());
    setExpandAll(false);
    loadChanges();
    reload();
  };

  const doPush = async () => {
    setBusy(true);
    const res = await window.scribe.llm.pushKb();
    setBusy(false);
    if (!res.ok) reportError(gitErrText(t, res));
    reload();
  };

  const doPull = async () => {
    setBusy(true);
    const res = await window.scribe.llm.pullKb();
    setBusy(false);
    if (!res.ok) reportError(gitErrText(t, res));
    loadChanges();
    reload();
  };

  return (
    <section className="flex flex-col gap-3 rounded-xl border bg-card p-5">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold tracking-tight">
          <HugeiconsIcon
            icon={GitCommitIcon}
            className="size-4 text-muted-foreground"
          />
          {t("git.changes")}
          {list.length > 0 && (
            <span className="font-normal text-muted-foreground">
              {list.length}
            </span>
          )}
        </h3>
        <div className="flex items-center gap-1.5">
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => void doPull()}
          >
            ↓ {t("git.pull")}
            {status.behind > 0 && (
              <span className="ml-1 text-muted-foreground">{status.behind}</span>
            )}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={busy || status.ahead === 0}
            onClick={() => void doPush()}
          >
            ↑ {t("git.push")}
            {status.ahead > 0 && (
              <span className="ml-1 text-muted-foreground">{status.ahead}</span>
            )}
          </Button>
        </div>
      </div>

      {list.length === 0 ? (
        <p className="text-xs text-muted-foreground">{t("git.clean")}</p>
      ) : (
        <>
          <div className="flex items-center gap-2 border-b pb-1.5">
            <input
              type="checkbox"
              checked={allSelected}
              onChange={toggleAll}
              className="size-3.5 accent-primary"
              aria-label={t("git.selectAll")}
            />
            <span className="flex-1 text-[11px] uppercase tracking-wider text-muted-foreground">
              {t("git.selectAll")}
            </span>
            <Button
              variant="ghost"
              size="sm"
              onClick={toggleExpandAll}
              aria-pressed={expandAll}
              className="h-auto py-0.5 text-[11px] text-muted-foreground hover:text-foreground"
            >
              {expandAll ? t("git.collapseAll") : t("git.expandAll")}
            </Button>
          </div>
          <ul className="flex flex-col">
            {list.map((c) => (
              <ChangeRow
                key={c.path}
                change={c}
                open={expandAll || openPaths.has(c.path)}
                onToggleOpen={() => toggleOpen(c.path)}
                selected={selected.has(c.path)}
                onToggleSelect={() => toggle(c.path)}
                reloadTick={reloadTick}
              />
            ))}
          </ul>

          <div className="flex flex-col gap-2 border-t pt-3">
            <Input
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder={t("git.commitPlaceholder")}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === "Enter")
                  void doCommit();
              }}
            />
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-muted-foreground">
                {selected.size > 0
                  ? t("git.willCommit", { n: String(selected.size) })
                  : t("git.selectToCommit")}
              </span>
              <Button size="sm" disabled={!canCommit} onClick={() => void doCommit()}>
                <HugeiconsIcon icon={GitCommitIcon} className="size-3.5" />
                {t("git.commit")}
              </Button>
            </div>
          </div>
        </>
      )}
    </section>
  );
}

/** One changed-file row in the source-control list: checkbox + status letter +
 *  path (click to toggle its diff inline). When `open`, lazily fetches the
 *  file's diff vs HEAD and refetches whenever `reloadTick` advances; the
 *  previous diff stays visible during a refetch (no synchronous reset). */
function ChangeRow({
  change,
  open,
  onToggleOpen,
  selected,
  onToggleSelect,
  reloadTick,
}: {
  change: KbChange;
  open: boolean;
  onToggleOpen: () => void;
  selected: boolean;
  onToggleSelect: () => void;
  reloadTick: number;
}) {
  const [diff, setDiff] = useState<KbDiff | null>(null);
  useEffect(() => {
    if (!open) return;
    let alive = true;
    void window.scribe.llm
      .kbFileDiff(change.path)
      .then((d) => alive && setDiff(d))
      .catch(() => alive && setDiff({ untracked: false, text: "" }));
    return () => {
      alive = false;
    };
  }, [open, change.path, reloadTick]);

  const badge = CHANGE_BADGE[change.status];
  return (
    <li className="flex flex-col">
      <div className="flex items-center gap-2 py-1 text-[13px]">
        <input
          type="checkbox"
          checked={selected}
          onChange={onToggleSelect}
          className="size-3.5 accent-primary"
          aria-label={change.path}
        />
        <button
          type="button"
          onClick={onToggleOpen}
          aria-expanded={open}
          className="flex min-w-0 flex-1 items-center gap-2 text-left hover:underline"
        >
          <span
            title={change.status}
            className={cn(
              "w-3 shrink-0 text-center font-mono font-semibold",
              badge.cls,
            )}
          >
            {badge.letter}
          </span>
          <span className="truncate">{change.path}</span>
        </button>
      </div>
      {open && <DiffView diff={diff} className="mb-1 ml-6 max-h-80" />}
    </li>
  );
}
