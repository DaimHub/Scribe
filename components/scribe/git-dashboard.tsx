"use client";

import { useCallback, useEffect, useState } from "react";
import { useT } from "@/lib/i18n";
import { useScribe } from "@/lib/store";
import { cn } from "@/lib/utils";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  ArrowDown01Icon,
  ArrowRight01Icon,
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
  KbTreeNode,
  MeetingRow,
} from "@/lib/scribe-global";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  KB_DRAG_MIME,
  decodeKbDrag,
  encodeKbDrag,
  useKbMove,
  type KbSection,
} from "@/lib/kb-dnd";
import { useKbCrossSectionMove } from "@/components/scribe/kb-cross-section-dialog";
import {
  countFiles,
  looseMeetings,
  meetingsInFolder,
  relTo,
} from "@/lib/kb-tree";
import {
  GitStatusBadge,
  gitStatusClass,
  useKbGitStatusCtx,
} from "@/lib/kb-git-status";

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
  const [tree, setTree] = useState<{
    companyRoot: string;
    personalRoot: string;
    company: KbTreeNode[];
    personal: KbTreeNode[];
  } | null>(null);
  // Absolute path of the folder/section-root currently under a drag (for the
  // drop-highlight ring); null when nothing is being hovered.
  const [dropTarget, setDropTarget] = useState<string | null>(null);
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

  const meetingCount = (items: KbEntry[]) =>
    items.filter((e) => e.kind === "meeting").length;

  // The meetings whose note is actually materialized in this repo (i.e. tracked
  // by git) — the ids the KB index lists as meeting notes for that section. We
  // pull kb_folder/title from the store and place them in their folders, so the
  // Git view mirrors the committed notes (not every diarized-but-unwritten one).
  const notedMeetings = (repo: "company" | "personal"): MeetingRow[] => {
    const ids = new Set(
      (entries?.[repo] ?? [])
        .filter((e) => e.kind === "meeting" && e.meetingId)
        .map((e) => e.meetingId as string),
    );
    return meetings.filter((m) => ids.has(m.id));
  };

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
        {(["company", "personal"] as const).map((repo) => {
          const items = entries?.[repo] ?? [];
          const nodes = tree?.[repo] ?? [];
          const sectionRoot =
            repo === "company" ? tree?.companyRoot : tree?.personalRoot;
          const mtgs = notedMeetings(repo);
          // Meetings not filed under any existing folder render at the section
          // root (loose / orphaned folder), like the sidebar.
          const loose = sectionRoot
            ? looseMeetings(mtgs, nodes, sectionRoot)
            : [];
          const isEmpty = nodes.length === 0 && loose.length === 0;
          // Uncommitted changes in this section — surfaced on the header so the
          // change indicator the inner folders show also bubbles up to the top.
          const changeN = sectionRoot ? git.folderChangeCount(sectionRoot) : 0;
          return (
            <div
              key={repo}
              onDragOver={(e) => {
                if (!sectionRoot) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                setDropTarget(sectionRoot);
              }}
              onDragLeave={(e) => {
                if (
                  !e.currentTarget.contains(e.relatedTarget as Node) &&
                  dropTarget === sectionRoot
                ) {
                  setDropTarget(null);
                }
              }}
              onDrop={(e) => {
                e.preventDefault();
                setDropTarget(null);
                const d = decodeKbDrag(e.dataTransfer.getData(KB_DRAG_MIME));
                if (!sectionRoot || !d || d.meetingId) return;
                moveEntry(d.path, sectionRoot, d.section, repo);
              }}
              className={cn(
                "flex flex-col gap-1 rounded-lg border p-3",
                dropTarget != null &&
                  dropTarget === sectionRoot &&
                  "ring-2 ring-primary/60",
              )}
            >
              <div className="flex items-center gap-2 text-sm font-medium">
                <HugeiconsIcon
                  icon={FolderLibraryIcon}
                  className="size-4 text-muted-foreground"
                />
                {repo === "company"
                  ? t("kbSection.company")
                  : t("kbSection.personal")}
                {changeN > 0 && (
                  <span
                    title={t("git.changes")}
                    className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500/15 px-1 text-[10px] font-semibold tabular-nums text-amber-600 dark:text-amber-400"
                  >
                    {changeN}
                  </span>
                )}
                <span className="text-xs font-normal text-muted-foreground">
                  · {meetingCount(items)} {t("git.meetings")} ·{" "}
                  {countFiles(nodes)} {t("git.docs")}
                </span>
              </div>
              {isEmpty ? (
                <p className="px-1 py-1 text-xs text-muted-foreground">
                  {t("git.emptyFolder")}
                </p>
              ) : (
                <div className="mt-1 flex flex-col">
                  {loose.map((m) => (
                    <GitMeetingRow
                      key={m.id}
                      meeting={m}
                      depth={0}
                      onSelect={selectMeeting}
                    />
                  ))}
                  {nodes.map((n) => (
                    <KbTreeNodeView
                      key={n.path}
                      node={n}
                      depth={0}
                      section={repo}
                      onOpen={openInApp}
                      onMove={(src, destDir, from) =>
                        moveEntry(src, destDir, from, repo)
                      }
                      dropTarget={dropTarget}
                      setDropTarget={setDropTarget}
                      sectionRoot={sectionRoot ?? ""}
                      meetings={mtgs}
                      onSelectMeeting={selectMeeting}
                    />
                  ))}
                </div>
              )}
            </div>
          );
        })}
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

/** One node of the KB arborescence — a collapsible folder, or a clickable file
 *  that opens in the OS editor. Folders also list the meeting notes filed under
 *  them (the repo's tracked notes), so the Git view mirrors what's committed.
 *  Files/notes carry a VS Code-style git-status tint + badge. Recurses. */
function KbTreeNodeView({
  node,
  depth,
  section,
  onOpen,
  onMove,
  dropTarget,
  setDropTarget,
  sectionRoot,
  meetings,
  onSelectMeeting,
}: {
  node: KbTreeNode;
  depth: number;
  section: KbSection;
  onOpen: (path?: string) => void;
  onMove: (src: string, destDir: string, fromSection: KbSection) => void;
  dropTarget: string | null;
  setDropTarget: (p: string | null) => void;
  sectionRoot: string;
  meetings: MeetingRow[];
  onSelectMeeting: (id: string) => void;
}) {
  const [open, setOpen] = useState(depth === 0);
  const t = useT();
  const git = useKbGitStatusCtx();
  const indent = { paddingLeft: `${depth * 14 + 4}px` };

  const onDragStart = (e: React.DragEvent) => {
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData(KB_DRAG_MIME, encodeKbDrag(section, node.path));
  };

  if (node.type === "file") {
    const fileSt = git.pathStatus(node.path);
    return (
      // A draggable <div> (not <button>): Chromium doesn't reliably honor
      // `draggable` on form controls, and the grab cursor signals it can move.
      <div
        role="button"
        tabIndex={0}
        draggable
        title={t("kb.dragHandle")}
        onDragStart={onDragStart}
        onClick={() => onOpen(node.path)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onOpen(node.path);
          }
        }}
        style={indent}
        className="flex cursor-grab items-center gap-1.5 rounded py-1 pr-2 text-left text-[13px] text-muted-foreground transition-colors select-none hover:bg-accent hover:text-foreground active:cursor-grabbing"
      >
        <HugeiconsIcon icon={Doc01Icon} className="size-3.5 shrink-0 opacity-70" />
        <span
          className={cn("flex-1 truncate", fileSt && gitStatusClass(fileSt))}
        >
          {node.name}
        </span>
        {fileSt && <GitStatusBadge status={fileSt} />}
      </div>
    );
  }
  const relPath = relTo(sectionRoot, node.path);
  const folderMtgs = meetingsInFolder(meetings, relPath);
  const folderChanged = git.folderHasChange(node.path);
  return (
    // The wrapper (not just the button) is the drop zone, so dragging anywhere
    // over a folder's contents targets that folder. stopPropagation keeps the
    // event from also lighting up an ancestor folder / the section root.
    <div
      className="flex flex-col"
      onDragOver={(e) => {
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = "move";
        setDropTarget(node.path);
      }}
      onDragLeave={(e) => {
        if (
          !e.currentTarget.contains(e.relatedTarget as Node) &&
          dropTarget === node.path
        ) {
          setDropTarget(null);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setDropTarget(null);
        const d = decodeKbDrag(e.dataTransfer.getData(KB_DRAG_MIME));
        if (!d || d.meetingId) return;
        // Ignore dropping onto itself or into its own subtree.
        if (d.path === node.path || node.path.startsWith(d.path + "/")) return;
        onMove(d.path, node.path, d.section);
      }}
    >
      <div
        role="button"
        tabIndex={0}
        draggable
        title={t("kb.dragHandle")}
        onDragStart={onDragStart}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setOpen((v) => !v);
          }
        }}
        style={indent}
        className={cn(
          "flex cursor-grab items-center gap-1 rounded py-1 pr-2 text-left text-[13px] font-medium transition-colors select-none hover:bg-accent active:cursor-grabbing",
          dropTarget === node.path && "ring-2 ring-inset ring-primary/60",
        )}
      >
        <HugeiconsIcon
          icon={open ? ArrowDown01Icon : ArrowRight01Icon}
          className="size-3.5 shrink-0 text-muted-foreground"
        />
        <HugeiconsIcon
          icon={Folder01Icon}
          className="size-3.5 shrink-0 text-muted-foreground"
        />
        <span className="flex-1 truncate">{node.name}</span>
        {folderChanged && (
          <span
            title={t("git.changes")}
            className="size-1.5 shrink-0 rounded-full bg-amber-500"
          />
        )}
        <span className="text-[11px] font-normal text-muted-foreground">
          {(node.children?.length ?? 0) + folderMtgs.length}
        </span>
      </div>
      {open && (
        <>
          {folderMtgs.map((m) => (
            <GitMeetingRow
              key={m.id}
              meeting={m}
              depth={depth + 1}
              onSelect={onSelectMeeting}
            />
          ))}
          {node.children?.map((c) => (
            <KbTreeNodeView
              key={c.path}
              node={c}
              depth={depth + 1}
              section={section}
              onOpen={onOpen}
              onMove={onMove}
              dropTarget={dropTarget}
              setDropTarget={setDropTarget}
              sectionRoot={sectionRoot}
              meetings={meetings}
              onSelectMeeting={onSelectMeeting}
            />
          ))}
        </>
      )}
    </div>
  );
}

/** A meeting note in the Git view's structure: its title, tinted by git status,
 *  with a status badge. Clicking opens the meeting (swaps to the Réunions view).
 *  Not draggable — meeting moves happen in the sidebar. */
function GitMeetingRow({
  meeting,
  depth,
  onSelect,
}: {
  meeting: MeetingRow;
  depth: number;
  onSelect: (id: string) => void;
}) {
  const git = useKbGitStatusCtx();
  const st = git.meetingStatus(meeting.id);
  const indent = { paddingLeft: `${depth * 14 + 4}px` };
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onSelect(meeting.id)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelect(meeting.id);
        }
      }}
      style={indent}
      className="flex cursor-pointer items-center gap-1.5 rounded py-1 pr-2 text-left text-[13px] text-muted-foreground transition-colors select-none hover:bg-accent hover:text-foreground"
    >
      <HugeiconsIcon icon={Mic01Icon} className="size-3.5 shrink-0 opacity-70" />
      <span className={cn("flex-1 truncate", st && gitStatusClass(st))}>
        {meeting.title}
      </span>
      {st && <GitStatusBadge status={st} />}
    </div>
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

/** Split a diff into colorable lines. Untracked files render as all-added. */
function diffLines(
  d: KbDiff,
): { kind: "add" | "del" | "hunk" | "meta" | "ctx"; text: string }[] {
  if (d.untracked)
    return d.text.split("\n").map((text) => ({ kind: "add" as const, text }));
  return d.text.split("\n").map((l) => {
    if (l.startsWith("@@")) return { kind: "hunk" as const, text: l };
    if (
      l.startsWith("+++") ||
      l.startsWith("---") ||
      l.startsWith("diff ") ||
      l.startsWith("index ") ||
      l.startsWith("new file") ||
      l.startsWith("deleted file") ||
      l.startsWith("rename ") ||
      l.startsWith("similarity ")
    )
      return { kind: "meta" as const, text: l };
    if (l.startsWith("+")) return { kind: "add" as const, text: l };
    if (l.startsWith("-")) return { kind: "del" as const, text: l };
    return { kind: "ctx" as const, text: l };
  });
}

function DiffView({ diff }: { diff: KbDiff | null }) {
  const t = useT();
  if (!diff)
    return <div className="px-2 py-2 text-xs text-muted-foreground">…</div>;
  if (!diff.text.trim())
    return (
      <div className="px-2 py-2 text-xs text-muted-foreground">
        {t("git.noDiff")}
      </div>
    );
  return (
    <pre className="mb-1 ml-6 max-h-80 overflow-auto rounded-md border bg-muted/30 p-2 font-mono text-[11px] leading-relaxed">
      {diffLines(diff).map((ln, i) => (
        <div
          key={i}
          className={cn(
            "whitespace-pre-wrap",
            ln.kind === "add" &&
              "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
            ln.kind === "del" &&
              "bg-red-500/10 text-red-700 dark:text-red-300",
            ln.kind === "hunk" && "text-sky-600 dark:text-sky-400",
            ln.kind === "meta" && "text-muted-foreground",
          )}
        >
          {ln.text || " "}
        </div>
      ))}
    </pre>
  );
}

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
  const [diffFor, setDiffFor] = useState<string | null>(null);
  const [diff, setDiff] = useState<KbDiff | null>(null);

  const loadChanges = useCallback(() => {
    void window.scribe.llm
      .listKbChanges()
      .then((c) => {
        setChanges(c);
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

  const showDiff = (p: string) => {
    if (diffFor === p) {
      setDiffFor(null);
      setDiff(null);
      return;
    }
    setDiffFor(p);
    setDiff(null);
    void window.scribe.llm
      .kbFileDiff(p)
      .then(setDiff)
      .catch(() => setDiff({ untracked: false, text: "" }));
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
    setDiffFor(null);
    setDiff(null);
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
            <span className="text-[11px] uppercase tracking-wider text-muted-foreground">
              {t("git.selectAll")}
            </span>
          </div>
          <ul className="flex flex-col">
            {list.map((c) => {
              const badge = CHANGE_BADGE[c.status];
              return (
                <li key={c.path} className="flex flex-col">
                  <div className="flex items-center gap-2 py-1 text-[13px]">
                    <input
                      type="checkbox"
                      checked={selected.has(c.path)}
                      onChange={() => toggle(c.path)}
                      className="size-3.5 accent-primary"
                      aria-label={c.path}
                    />
                    <button
                      type="button"
                      onClick={() => showDiff(c.path)}
                      className="flex min-w-0 flex-1 items-center gap-2 text-left hover:underline"
                    >
                      <span
                        title={c.status}
                        className={cn(
                          "w-3 shrink-0 text-center font-mono font-semibold",
                          badge.cls,
                        )}
                      >
                        {badge.letter}
                      </span>
                      <span className="truncate">{c.path}</span>
                    </button>
                  </div>
                  {diffFor === c.path && <DiffView diff={diff} />}
                </li>
              );
            })}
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
