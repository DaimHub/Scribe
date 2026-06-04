"use client";

import { useEffect, useMemo, useState } from "react";
import { useScribe, formatDuration } from "@/lib/store";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  ArrowRight01Icon,
  Delete02Icon,
  Doc01Icon,
  Edit02Icon,
  FolderAddIcon,
  Folder01Icon,
  Mic01Icon,
  MoreHorizontalIcon,
} from "@hugeicons/core-free-icons";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type {
  KbTreeNode,
  MeetingRow,
  MeetingStatus,
} from "@/lib/scribe-global";
import {
  KB_DRAG_MIME,
  decodeKbDrag,
  encodeKbDrag,
  useKbMove,
  type KbSection,
} from "@/lib/kb-dnd";

const STATUS_DOT: Record<MeetingStatus, string> = {
  recording: "bg-red-500 animate-pulse",
  recorded: "bg-amber-500",
  transcribing: "bg-blue-500 animate-pulse",
  transcribed: "bg-blue-500",
  diarized: "bg-blue-500",
  done: "bg-emerald-500",
  error: "bg-destructive",
};

/** Create / rename actions a tree node can trigger (handled by MeetingSections,
 *  which owns the name dialog). */
type TreeActions = {
  /** Start a meeting note filed under `absFolder` (null = loose / section root). */
  startMeetingNote: (absFolder: string | null, section: KbSection) => void;
  newFolder: (parent: string) => void;
  rename: (target: string, current: string) => void;
  remove: (target: string, name: string) => void;
};

function MeetingRowItem({
  meeting,
  indentPx = 8,
}: {
  meeting: MeetingRow;
  indentPx?: number;
}) {
  const selectedId = useScribe((s) => s.selectedId);
  const selectMeeting = useScribe((s) => s.selectMeeting);
  const setPinned = useScribe((s) => s.setPinned);
  const deleteMeeting = useScribe((s) => s.deleteMeeting);
  const tagPairs = useScribe((s) => s.meetingTagPairs);
  const allTags = useScribe((s) => s.allTags);
  const t = useT();
  const isSelected = selectedId === meeting.id;

  const tagDots = useMemo(() => {
    const ids = tagPairs
      .filter((p) => p.meeting_id === meeting.id)
      .map((p) => p.tag_id);
    const byId = new Map(allTags.map((tag) => [tag.id, tag]));
    return ids
      .map((id) => byId.get(id)?.color ?? null)
      .filter((c): c is string => !!c)
      .slice(0, 3);
  }, [meeting.id, tagPairs, allTags]);

  return (
    <div
      onClick={() => void selectMeeting(meeting.id)}
      style={{ paddingLeft: `${indentPx}px` }}
      className={cn(
        "group/mtgrow flex cursor-default items-center gap-1.5 rounded-md py-1 pr-2 text-sm transition-colors",
        isSelected ? "bg-card" : "hover:bg-card/60",
      )}
    >
      <span
        className={cn(
          "inline-block size-1.5 shrink-0 rounded-full",
          STATUS_DOT[meeting.status],
        )}
      />
      {tagDots.map((c, i) => (
        <span
          key={i}
          className="inline-block size-1.5 shrink-0 rounded-full"
          style={{ background: c }}
        />
      ))}
      <span className="flex-1 truncate font-medium">{meeting.title}</span>
      {meeting.duration_ms != null && (
        <span className="shrink-0 font-mono text-[10px] tabular-nums text-muted-foreground opacity-0 group-hover/mtgrow:opacity-100">
          {formatDuration(meeting.duration_ms)}
        </span>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger
          onClick={(e) => e.stopPropagation()}
          className="inline-flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity hover:bg-accent group-hover/mtgrow:opacity-100 data-[state=open]:opacity-100"
        >
          <HugeiconsIcon icon={MoreHorizontalIcon} className="size-3.5" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48">
          <DropdownMenuItem
            onClick={() => void setPinned(meeting.id, !meeting.pinned)}
          >
            {meeting.pinned ? t("tree.unpin") : t("tree.pinToTop")}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            onClick={() => {
              if (
                window.confirm(
                  t("tree.deleteMeetingConfirm", { name: meeting.title }),
                )
              ) {
                void deleteMeeting(meeting.id);
              }
            }}
          >
            {t("tree.deleteMeeting")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

/** A small hover icon-button used in the KB tree rows + section headers. */
function RowIcon({
  icon,
  label,
  onClick,
}: {
  icon: typeof FolderAddIcon;
  label: string;
  onClick: () => void;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        aria-label={label}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          onClick();
        }}
        className="inline-flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
      >
        <HugeiconsIcon icon={icon} className="size-3.5" />
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

/** One node of the KB docs arborescence in the sidebar — a collapsible folder
 *  or a Markdown file (opens in the in-app doc viewer). Hover reveals icon
 *  buttons for create (folders) / rename / delete. */
function SidebarTreeNode({
  node,
  depth,
  actions,
  section,
  onMove,
  dropTarget,
  setDropTarget,
  sectionRoot,
  meetingsFor,
}: {
  node: KbTreeNode;
  depth: number;
  actions: TreeActions;
  section: KbSection;
  onMove: (src: string, destDir: string) => void;
  dropTarget: string | null;
  setDropTarget: (p: string | null) => void;
  /** This section's repo root — to derive the node's path relative to it. */
  sectionRoot: string;
  /** Meetings filed directly under this folder's relative path. */
  meetingsFor: (relPath: string) => MeetingRow[];
}) {
  const openDoc = useScribe((s) => s.openDoc);
  const activeDocPath = useScribe((s) => s.activeDocPath);
  const [open, setOpen] = useState(false);
  const t = useT();
  const indent = { paddingLeft: `${depth * 12 + 8}px` };
  const isFile = node.type === "file";
  const selected = isFile && activeDocPath === node.path;
  // Path relative to the section root — the key a meeting's kb_folder matches.
  const relPath = relTo(sectionRoot, node.path);

  return (
    // Folders are drop zones across their whole subtree (stopPropagation keeps
    // the event from also lighting up an ancestor folder / the section root).
    <div
      className="flex flex-col"
      onDragOver={(e) => {
        if (isFile) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = "move";
        setDropTarget(node.path);
      }}
      onDragLeave={(e) => {
        if (isFile) return;
        if (
          !e.currentTarget.contains(e.relatedTarget as Node) &&
          dropTarget === node.path
        ) {
          setDropTarget(null);
        }
      }}
      onDrop={(e) => {
        if (isFile) return;
        e.preventDefault();
        e.stopPropagation();
        setDropTarget(null);
        const d = decodeKbDrag(e.dataTransfer.getData(KB_DRAG_MIME));
        if (!d || d.section !== section) return;
        if (d.path === node.path || node.path.startsWith(d.path + "/")) return;
        onMove(d.path, node.path);
      }}
    >
      <div
        role="button"
        tabIndex={0}
        draggable
        title={t("kb.dragHandle")}
        onDragStart={(e) => {
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData(KB_DRAG_MIME, encodeKbDrag(section, node.path));
        }}
        onClick={() => (isFile ? openDoc(node.path) : setOpen((v) => !v))}
        className={cn(
          "group/kbrow flex cursor-grab items-center gap-1 rounded-md py-1 pr-1 text-[13px] transition-colors select-none active:cursor-grabbing",
          selected
            ? "bg-card text-foreground"
            : "text-sidebar-foreground/75 hover:bg-card/60",
          !isFile &&
            dropTarget === node.path &&
            "ring-2 ring-inset ring-primary/60",
        )}
        style={indent}
      >
        {isFile ? (
          <HugeiconsIcon
            icon={Doc01Icon}
            className="size-3.5 shrink-0 opacity-60"
          />
        ) : (
          <>
            <HugeiconsIcon
              icon={ArrowRight01Icon}
              className={cn(
                "size-3 shrink-0 text-muted-foreground transition-transform",
                open && "rotate-90",
              )}
            />
            <HugeiconsIcon
              icon={Folder01Icon}
              className="size-3.5 shrink-0 opacity-70"
            />
          </>
        )}
        <span className="flex-1 truncate">{node.name}</span>
        <div
          className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover/kbrow:opacity-100"
          onClick={(e) => e.stopPropagation()}
        >
          {!isFile && (
            <>
              <RowIcon
                icon={Mic01Icon}
                label={t("kb.startMeetingNote")}
                onClick={() => actions.startMeetingNote(node.path, section)}
              />
              <RowIcon
                icon={FolderAddIcon}
                label={t("kb.newFolder")}
                onClick={() => actions.newFolder(node.path)}
              />
            </>
          )}
          <RowIcon
            icon={Edit02Icon}
            label={t("common.rename")}
            onClick={() => actions.rename(node.path, node.name)}
          />
          <RowIcon
            icon={Delete02Icon}
            label={t("common.delete")}
            onClick={() => actions.remove(node.path, node.name)}
          />
        </div>
      </div>
      {!isFile && open && (
        <>
          {meetingsFor(relPath).map((m) => (
            <MeetingRowItem
              key={m.id}
              meeting={m}
              indentPx={(depth + 1) * 12 + 8}
            />
          ))}
          {node.children?.map((c) => (
            <SidebarTreeNode
              key={c.path}
              node={c}
              depth={depth + 1}
              actions={actions}
              section={section}
              onMove={onMove}
              dropTarget={dropTarget}
              setDropTarget={setDropTarget}
              sectionRoot={sectionRoot}
              meetingsFor={meetingsFor}
            />
          ))}
        </>
      )}
    </div>
  );
}

type KbDialogState = {
  mode: "newFolder" | "rename";
  /** Parent dir for the create mode; the target path for rename. */
  target: string;
  initial: string;
};

/** Name-input dialog for create/rename (Electron has no window.prompt). */
function KbNameDialog({
  state,
  onClose,
  onSubmit,
}: {
  state: KbDialogState | null;
  onClose: () => void;
  onSubmit: (name: string) => void;
}) {
  const t = useT();
  const [value, setValue] = useState("");
  useEffect(() => {
    setValue(state?.initial ?? "");
  }, [state]);
  if (!state) return null;
  const title =
    state.mode === "newFolder" ? t("kb.newFolder") : t("common.rename");
  return (
    <Dialog
      open
      onOpenChange={(o: boolean) => {
        if (!o) onClose();
      }}
    >
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const v = value.trim();
            if (v) onSubmit(v);
          }}
          className="flex flex-col gap-4"
        >
          <Input
            autoFocus
            value={value}
            onChange={(e) => setValue(e.target.value)}
            placeholder={t("kb.namePlaceholder")}
          />
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={!value.trim()}>
              {state.mode === "rename" ? t("common.save") : t("kb.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The meeting list + KB docs arborescence, organized by the single KB
 * structure: Team (company) and Personal (perso/) sections. Meetings come from
 * the DB; the docs tree comes from the files. Folders/notes can be created,
 * renamed, and deleted in place; clicking a note opens the in-app doc viewer.
 */
export function MeetingSections() {
  const meetings = useScribe((s) => s.meetings);
  const activeTagId = useScribe((s) => s.activeTagId);
  const tagPairs = useScribe((s) => s.meetingTagPairs);
  const startRecording = useScribe((s) => s.startRecording);
  const t = useT();
  const [open, setOpen] = useState({ company: true, personal: true });
  const [dialog, setDialog] = useState<KbDialogState | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const move = useKbMove();

  // The KB docs arborescence (folders + Markdown files), per section. Meeting
  // notes are excluded from the tree (they show as meetings below); this is the
  // rest of the knowledge base — navigable + editable in the sidebar.
  const [tree, setTree] = useState<{
    companyRoot: string;
    personalRoot: string;
    company: KbTreeNode[];
    personal: KbTreeNode[];
  } | null>(null);
  useEffect(() => {
    let alive = true;
    const load = () =>
      void window.scribe.llm
        .listKbTree()
        .then((tr) => alive && setTree(tr))
        .catch(() => undefined);
    load();
    const off = window.scribe.tree.onInvalidated(load);
    return () => {
      alive = false;
      off?.();
    };
  }, []);

  // Start a meeting whose note is filed under the clicked folder. The section
  // (company/personal) sets Team/Personal; kbFolder is the folder's path
  // relative to that section's repo root. absFolder null = loose (section root).
  function startMeetingNote(absFolder: string | null, sectionKey: KbSection) {
    const root =
      sectionKey === "company" ? tree?.companyRoot : tree?.personalRoot;
    const kbFolder =
      absFolder && root && absFolder !== root
        ? absFolder.slice(root.length).replace(/^[/\\]+/, "")
        : null;
    void startRecording({ visibility: sectionKey, kbFolder });
  }

  const actions: TreeActions = {
    startMeetingNote,
    newFolder: (parent) =>
      setDialog({ mode: "newFolder", target: parent, initial: "" }),
    rename: (target, current) =>
      setDialog({ mode: "rename", target, initial: current }),
    remove: (target, name) => {
      if (window.confirm(t("kb.deleteConfirm", { name }))) {
        void window.scribe.llm.deleteKbEntry(target);
      }
    },
  };

  async function submitDialog(name: string) {
    const d = dialog;
    if (!d) return;
    setDialog(null);
    if (d.mode === "newFolder") {
      await window.scribe.llm.createKbFolder(d.target, name);
    } else {
      await window.scribe.llm.renameKbEntry(d.target, name);
    }
  }

  const filtered = useMemo(() => {
    let ms = meetings;
    if (activeTagId) {
      const ids = new Set(
        tagPairs.filter((p) => p.tag_id === activeTagId).map((p) => p.meeting_id),
      );
      ms = ms.filter((m) => ids.has(m.id));
    }
    return [...ms].sort((a, b) => b.started_at_ms - a.started_at_ms);
  }, [meetings, activeTagId, tagPairs]);

  const company = filtered.filter((m) => m.visibility === "company");
  const personal = filtered.filter((m) => m.visibility !== "company");

  const section = (
    key: "company" | "personal",
    label: string,
    items: MeetingRow[],
    nodes: KbTreeNode[],
    rootPath: string,
  ) => (
    <div className="flex flex-col">
      <div
        className={cn(
          "group/kbsec flex items-center gap-1 rounded-md px-3 py-1.5",
          rootPath !== "" &&
            dropTarget === rootPath &&
            "ring-1 ring-inset ring-primary/50",
        )}
        onDragOver={(e) => {
          if (!rootPath) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = "move";
          setDropTarget(rootPath);
        }}
        onDragLeave={(e) => {
          if (
            !e.currentTarget.contains(e.relatedTarget as Node) &&
            dropTarget === rootPath
          ) {
            setDropTarget(null);
          }
        }}
        onDrop={(e) => {
          e.preventDefault();
          setDropTarget(null);
          const d = decodeKbDrag(e.dataTransfer.getData(KB_DRAG_MIME));
          if (!rootPath || !d || d.section !== key) return;
          move(d.path, rootPath);
        }}
      >
        <button
          type="button"
          onClick={() => setOpen((o) => ({ ...o, [key]: !o[key] }))}
          aria-expanded={open[key]}
          className="flex flex-1 items-center gap-1 text-left text-[11px] font-medium uppercase tracking-wider text-sidebar-foreground/55 transition-colors hover:text-sidebar-foreground/80"
        >
          <HugeiconsIcon
            icon={ArrowRight01Icon}
            className={cn(
              "size-3 shrink-0 transition-transform",
              open[key] && "rotate-90",
            )}
          />
          {label}
          <span className="ml-1 font-normal text-sidebar-foreground/35">
            {items.length + countFiles(nodes)}
          </span>
        </button>
        {rootPath && (
          <div className="flex items-center gap-0.5 opacity-0 transition-opacity group-hover/kbsec:opacity-100">
            <RowIcon
              icon={Mic01Icon}
              label={t("kb.startMeetingNote")}
              onClick={() => actions.startMeetingNote(null, key)}
            />
            <RowIcon
              icon={FolderAddIcon}
              label={t("kb.newFolder")}
              onClick={() => actions.newFolder(rootPath)}
            />
          </div>
        )}
      </div>
      {open[key] && (
        <div
          className="flex flex-col px-2"
          onDragOver={(e) => {
            if (!rootPath) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
            setDropTarget(rootPath);
          }}
          onDragLeave={(e) => {
            if (
              !e.currentTarget.contains(e.relatedTarget as Node) &&
              dropTarget === rootPath
            ) {
              setDropTarget(null);
            }
          }}
          onDrop={(e) => {
            e.preventDefault();
            setDropTarget(null);
            const d = decodeKbDrag(e.dataTransfer.getData(KB_DRAG_MIME));
            if (!rootPath || !d || d.section !== key) return;
            move(d.path, rootPath);
          }}
        >
          {looseMeetings(items, nodes, rootPath).map((m) => (
            <MeetingRowItem key={m.id} meeting={m} />
          ))}
          {nodes.map((n) => (
            <SidebarTreeNode
              key={n.path}
              node={n}
              depth={0}
              actions={actions}
              section={key}
              onMove={move}
              dropTarget={dropTarget}
              setDropTarget={setDropTarget}
              sectionRoot={rootPath}
              meetingsFor={(rel) => meetingsInFolder(items, rel)}
            />
          ))}
        </div>
      )}
    </div>
  );

  return (
    <div className="flex flex-col gap-1 pb-2">
      {section(
        "company",
        t("kbSection.company"),
        company,
        tree?.company ?? [],
        tree?.companyRoot ?? "",
      )}
      {section(
        "personal",
        t("kbSection.personal"),
        personal,
        tree?.personal ?? [],
        tree?.personalRoot ?? "",
      )}
      <KbNameDialog
        state={dialog}
        onClose={() => setDialog(null)}
        onSubmit={(name) => void submitDialog(name)}
      />
    </div>
  );
}

/** Path of `abs` relative to a section's repo root (the key a meeting's
 *  kb_folder matches). */
function relTo(root: string, abs: string): string {
  return abs.startsWith(root)
    ? abs.slice(root.length).replace(/^[/\\]+/, "")
    : abs;
}

/** Meetings whose note is filed exactly under `relPath`. */
function meetingsInFolder(
  items: MeetingRow[],
  relPath: string,
): MeetingRow[] {
  return items.filter((m) => m.kb_folder === relPath);
}

/** Every folder's relative path present in the tree. */
function collectFolderRels(
  nodes: KbTreeNode[],
  root: string,
  out: Set<string>,
): Set<string> {
  for (const n of nodes) {
    if (n.type === "dir") {
      out.add(relTo(root, n.path));
      collectFolderRels(n.children ?? [], root, out);
    }
  }
  return out;
}

/** Meetings rendered at the section root: the loose ones (no kb_folder) plus any
 *  whose folder no longer exists (e.g. it was moved/renamed) — so a meeting is
 *  never lost, it just falls back to the top of its section. */
function looseMeetings(
  items: MeetingRow[],
  nodes: KbTreeNode[],
  root: string,
): MeetingRow[] {
  const rels = collectFolderRels(nodes, root, new Set());
  return items.filter((m) => !m.kb_folder || !rels.has(m.kb_folder));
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
