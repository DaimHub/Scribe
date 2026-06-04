"use client";

import { useEffect, useState } from "react";
import { useT } from "@/lib/i18n";
import { useScribe } from "@/lib/store";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  ArrowDown01Icon,
  ArrowRight01Icon,
  Doc01Icon,
  Folder01Icon,
  FolderLibraryIcon,
  GitBranchIcon,
  GitCommitIcon,
  Refresh01Icon,
} from "@hugeicons/core-free-icons";
import type { CompanyKbStatus, KbEntry, KbTreeNode } from "@/lib/scribe-global";
import {
  KB_DRAG_MIME,
  decodeKbDrag,
  encodeKbDrag,
  useKbMove,
  type KbSection,
} from "@/lib/kb-dnd";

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
  const handleMove = useKbMove();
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
  const [syncing, setSyncing] = useState(false);

  useEffect(() => {
    let alive = true;
    const load = () => {
      void window.scribe.llm
        .getCompanyKbStatus()
        .then((s) => alive && setStatus(s))
        .catch(() => undefined);
      void window.scribe.llm
        .listKbEntries()
        .then((e) => alive && setEntries(e))
        .catch(() => undefined);
      void window.scribe.llm
        .listKbTree()
        .then((tr) => alive && setTree(tr))
        .catch(() => undefined);
      void window.scribe.llm
        .recentKbCommits()
        .then((c) => alive && setCommits(c))
        .catch(() => undefined);
    };
    load();
    const off = window.scribe.tree.onInvalidated(load);
    return () => {
      alive = false;
      off?.();
    };
  }, []);

  async function sync() {
    setSyncing(true);
    try {
      setStatus(await window.scribe.llm.syncCompanyKb());
      void window.scribe.llm.recentKbCommits().then(setCommits).catch(() => undefined);
    } finally {
      setSyncing(false);
    }
  }

  const meetingCount = (items: KbEntry[]) =>
    items.filter((e) => e.kind === "meeting").length;

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-10 pb-16 pt-8">
      <header className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h2 className="text-2xl font-bold tracking-tight">{t("git.title")}</h2>
          <p className="text-sm text-muted-foreground">{t("git.subtitle")}</p>
        </div>
        {status?.cloned && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => void sync()}
            disabled={syncing}
            className="gap-1.5"
          >
            <HugeiconsIcon
              icon={Refresh01Icon}
              className={cn("size-3.5", syncing && "animate-spin")}
            />
            {syncing
              ? t("settings.ai.companyKb.busy")
              : t("settings.ai.companyKb.sync")}
          </Button>
        )}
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

      <section className="flex flex-col gap-3">
        <h3 className="text-sm font-semibold tracking-tight">
          {t("git.structure")}
        </h3>
        {(["company", "personal"] as const).map((repo) => {
          const items = entries?.[repo] ?? [];
          const nodes = tree?.[repo] ?? [];
          const sectionRoot =
            repo === "company" ? tree?.companyRoot : tree?.personalRoot;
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
                if (!sectionRoot || !d || d.section !== repo) return;
                void handleMove(d.path, sectionRoot);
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
                <span className="text-xs font-normal text-muted-foreground">
                  · {meetingCount(items)} {t("git.meetings")} ·{" "}
                  {countFiles(nodes)} {t("git.docs")}
                </span>
              </div>
              {nodes.length === 0 ? (
                <p className="px-1 py-1 text-xs text-muted-foreground">
                  {t("git.emptyFolder")}
                </p>
              ) : (
                <div className="mt-1 flex flex-col">
                  {nodes.map((n) => (
                    <KbTreeNodeView
                      key={n.path}
                      node={n}
                      depth={0}
                      section={repo}
                      onOpen={openInApp}
                      onMove={handleMove}
                      dropTarget={dropTarget}
                      setDropTarget={setDropTarget}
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
      </div>
    </div>
  );
}

/** Count Markdown files in a KB tree (recursively). */
function countFiles(nodes: KbTreeNode[]): number {
  let n = 0;
  for (const node of nodes) {
    if (node.type === "file") n += 1;
    else if (node.children) n += countFiles(node.children);
  }
  return n;
}

/** One node of the KB arborescence — a collapsible folder, or a clickable file
 *  that opens in the OS editor. Recurses for folder children. */
function KbTreeNodeView({
  node,
  depth,
  section,
  onOpen,
  onMove,
  dropTarget,
  setDropTarget,
}: {
  node: KbTreeNode;
  depth: number;
  section: KbSection;
  onOpen: (path?: string) => void;
  onMove: (src: string, destDir: string) => void;
  dropTarget: string | null;
  setDropTarget: (p: string | null) => void;
}) {
  const [open, setOpen] = useState(depth === 0);
  const t = useT();
  const indent = { paddingLeft: `${depth * 14 + 4}px` };

  const onDragStart = (e: React.DragEvent) => {
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData(KB_DRAG_MIME, encodeKbDrag(section, node.path));
  };

  if (node.type === "file") {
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
        <span className="truncate">{node.name}</span>
      </div>
    );
  }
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
        if (!d || d.section !== section) return;
        // Ignore dropping onto itself or into its own subtree.
        if (d.path === node.path || node.path.startsWith(d.path + "/")) return;
        onMove(d.path, node.path);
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
        <span className="truncate">{node.name}</span>
        <span className="text-[11px] font-normal text-muted-foreground">
          {node.children?.length ?? 0}
        </span>
      </div>
      {open &&
        node.children?.map((c) => (
          <KbTreeNodeView
            key={c.path}
            node={c}
            depth={depth + 1}
            section={section}
            onOpen={onOpen}
            onMove={onMove}
            dropTarget={dropTarget}
            setDropTarget={setDropTarget}
          />
        ))}
    </div>
  );
}
