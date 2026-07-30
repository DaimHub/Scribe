"use client";

import { useEffect, useMemo, useState } from "react";
import { useScribe, formatDuration } from "@/lib/store";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import {
  Icon,
  AddFolderIcon,
  DocumentTextIcon,
  FolderIcon,
  MenuDotsIcon,
  MicrophoneIcon,
  PenIcon,
  TrashBinTrashIcon,
} from "@/components/ui/icon";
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
import type { MeetingStatus } from "@/lib/scribe-global";
import { useKbMove, type KbSection } from "@/lib/kb-dnd";
import { useKbCrossSectionMove } from "@/components/scribe/kb-cross-section-dialog";
import {
  buildKbTreeData,
  kbSelectedTreeId,
  type KbItemMeta,
  type KbTreeSnapshot,
} from "@/lib/kb-tree-data";
import {
  GitStatusBadge,
  gitStatusClass,
  useKbGitStatusCtx,
} from "@/lib/kb-git-status";
import { KbTree } from "@/components/scribe/kb-tree";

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

/** A small hover icon-button used in the KB tree rows + section headers. */
function RowIcon({
  icon,
  label,
  onClick,
}: {
  icon: typeof AddFolderIcon;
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
        <Icon icon={icon} className="size-3.5" />
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

/** Right end of a row: the idle indicators (counts, git status) and the actions
 *  revealed on hover, stacked in one grid cell. The cell is as wide as the wider
 *  of the two and both are right-aligned, so the indicators still sit flush
 *  right while the pointer entering a row swaps them in place — no reflow of the
 *  `flex-1` name beside it. Toggling `display` here instead would resize that
 *  name column by up to 90px on every hover. */
function RowTail({
  idle,
  children,
}: {
  idle?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="grid shrink-0 items-center justify-items-end">
      {idle != null && (
        <div className="col-start-1 row-start-1 flex items-center gap-1.5 group-hover/row:invisible">
          {idle}
        </div>
      )}
      <div
        className="invisible col-start-1 row-start-1 flex items-center gap-0.5 group-hover/row:visible"
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  );
}

/** The full row content (after the tree's chevron/indent) for one KB tree node —
 *  a section header, a folder, a Markdown file, or a meeting note. Selection +
 *  expand/collapse + drag are handled by <TreeView>; this owns the chrome. */
function SidebarRow({
  meta,
  actions,
}: {
  meta: KbItemMeta;
  actions: TreeActions;
}) {
  const t = useT();
  const git = useKbGitStatusCtx();
  const setPinned = useScribe((s) => s.setPinned);
  const deleteMeeting = useScribe((s) => s.deleteMeeting);
  const tagPairs = useScribe((s) => s.meetingTagPairs);
  const allTags = useScribe((s) => s.allTags);

  const meeting = meta.kind === "meeting" ? meta.meeting : null;
  const tagDots = useMemo(() => {
    if (!meeting) return [] as string[];
    const ids = tagPairs
      .filter((p) => p.meeting_id === meeting.id)
      .map((p) => p.tag_id);
    const byId = new Map(allTags.map((tag) => [tag.id, tag]));
    return ids
      .map((id) => byId.get(id)?.color ?? null)
      .filter((c): c is string => !!c)
      .slice(0, 3);
  }, [meeting, tagPairs, allTags]);

  if (meta.kind === "section") {
    const changeN = meta.root ? git.folderChangeCount(meta.root) : 0;
    const counts = (
      <>
        <span className="font-normal text-sidebar-foreground/35">
          {meta.meetingCount + meta.fileCount}
        </span>
        {changeN > 0 && (
          <span
            title={t("git.changes")}
            className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500/15 px-1 text-[10px] font-semibold tabular-nums text-amber-600 dark:text-amber-400"
          >
            {changeN}
          </span>
        )}
      </>
    );
    return (
      <>
        <span className="flex-1 truncate text-[11px] font-medium uppercase tracking-wider text-sidebar-foreground/55">
          {meta.label}
        </span>
        {/* Count + change badge, pinned right; on hover they swap in place for
            the actions (so the count doesn't jump). */}
        {meta.root ? (
          <RowTail idle={counts}>
            <RowIcon
              icon={MicrophoneIcon}
              label={t("kb.startMeetingNote")}
              onClick={() => actions.startMeetingNote(null, meta.section)}
            />
            <RowIcon
              icon={AddFolderIcon}
              label={t("kb.newFolder")}
              onClick={() => actions.newFolder(meta.root)}
            />
          </RowTail>
        ) : (
          <span className="flex shrink-0 items-center gap-1.5">{counts}</span>
        )}
      </>
    );
  }

  if (meta.kind === "dir") {
    const changed = git.folderHasChange(meta.node.path);
    return (
      <>
        <Icon
          icon={FolderIcon}
          className="size-3.5 shrink-0 opacity-70"
        />
        <span className="flex-1 truncate">{meta.node.name}</span>
        <RowTail
          idle={
            changed ? (
              <span
                title={t("git.changes")}
                className="size-1.5 shrink-0 rounded-full bg-amber-500"
              />
            ) : undefined
          }
        >
          <RowIcon
            icon={MicrophoneIcon}
            label={t("kb.startMeetingNote")}
            onClick={() => actions.startMeetingNote(meta.node.path, meta.section)}
          />
          <RowIcon
            icon={AddFolderIcon}
            label={t("kb.newFolder")}
            onClick={() => actions.newFolder(meta.node.path)}
          />
          <RowIcon
            icon={PenIcon}
            label={t("common.rename")}
            onClick={() => actions.rename(meta.node.path, meta.node.name)}
          />
          <RowIcon
            icon={TrashBinTrashIcon}
            label={t("common.delete")}
            onClick={() => actions.remove(meta.node.path, meta.node.name)}
          />
        </RowTail>
      </>
    );
  }

  if (meta.kind === "file") {
    const fileSt = git.pathStatus(meta.node.path);
    return (
      <>
        <Icon
          icon={DocumentTextIcon}
          className="size-3.5 shrink-0 opacity-60"
        />
        <span className={cn("flex-1 truncate", fileSt && gitStatusClass(fileSt))}>
          {meta.node.name}
        </span>
        <RowTail idle={fileSt ? <GitStatusBadge status={fileSt} /> : undefined}>
          <RowIcon
            icon={PenIcon}
            label={t("common.rename")}
            onClick={() => actions.rename(meta.node.path, meta.node.name)}
          />
          <RowIcon
            icon={TrashBinTrashIcon}
            label={t("common.delete")}
            onClick={() => actions.remove(meta.node.path, meta.node.name)}
          />
        </RowTail>
      </>
    );
  }

  // meta.kind === "meeting"
  const m = meta.meeting;
  const gitSt = git.meetingStatus(m.id);
  return (
    <>
      <span
        className={cn(
          "inline-block size-1.5 shrink-0 rounded-full",
          STATUS_DOT[m.status],
        )}
      />
      {tagDots.map((c, i) => (
        <span
          key={i}
          className="inline-block size-1.5 shrink-0 rounded-full"
          style={{ background: c }}
        />
      ))}
      <span
        className={cn(
          "flex-1 truncate font-medium",
          gitSt && gitStatusClass(gitSt),
        )}
      >
        {m.title}
      </span>
      {gitSt && (
        <GitStatusBadge status={gitSt} className="group-hover/row:invisible" />
      )}
      {m.duration_ms != null && (
        <span className="shrink-0 font-mono text-[10px] tabular-nums text-muted-foreground opacity-0 group-hover/row:opacity-100">
          {formatDuration(m.duration_ms)}
        </span>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          className="inline-flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity hover:bg-accent group-hover/row:opacity-100 data-[state=open]:opacity-100"
        >
          <Icon icon={MenuDotsIcon} className="size-3.5" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48">
          <DropdownMenuItem onClick={() => void setPinned(m.id, !m.pinned)}>
            {m.pinned ? t("tree.unpin") : t("tree.pinToTop")}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            onClick={() => {
              if (
                window.confirm(t("tree.deleteMeetingConfirm", { name: m.title }))
              ) {
                void deleteMeeting(m.id);
              }
            }}
          >
            {t("tree.deleteMeeting")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </>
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
            aria-label={t("kb.namePlaceholder")}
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
 * The meeting list + KB docs arborescence, organized by the single KB structure:
 * Team (company) and Personal (perso/) sections, rendered as one folder tree
 * (<TreeView>). Meetings come from the DB and are merged into their KB folders;
 * the docs tree comes from the files. Folders/notes can be created, renamed,
 * deleted, and drag-moved in place; clicking a note opens the in-app viewer.
 */
export function MeetingSections() {
  const meetings = useScribe((s) => s.meetings);
  const activeTagId = useScribe((s) => s.activeTagId);
  const tagPairs = useScribe((s) => s.meetingTagPairs);
  const startRecording = useScribe((s) => s.startRecording);
  const openDoc = useScribe((s) => s.openDoc);
  const selectMeeting = useScribe((s) => s.selectMeeting);
  const selectedId = useScribe((s) => s.selectedId);
  const activeDocPath = useScribe((s) => s.activeDocPath);
  const moveMeeting = useScribe((s) => s.moveMeetingToFolder);
  const t = useT();
  const [dialog, setDialog] = useState<KbDialogState | null>(null);
  const move = useKbMove();
  const { requestCross, crossDialog } = useKbCrossSectionMove();

  // The KB docs arborescence (folders + Markdown files), per section. Meeting
  // notes are excluded from the raw tree (they show merged into their folders).
  const [tree, setTree] = useState<KbTreeSnapshot | null>(null);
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

  // Start a meeting whose note is filed under the clicked folder. `section`
  // sets Team/Personal; `absFolder` null = loose (section root), else the
  // folder's path relative to that section's repo root.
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

  const labels = useMemo(
    () => ({ company: t("kbSection.company"), personal: t("kbSection.personal") }),
    [t],
  );
  const items = useMemo(() => {
    const company = filtered.filter((m) => m.visibility === "company");
    const personal = filtered.filter((m) => m.visibility !== "company");
    return buildKbTreeData(tree, company, personal, labels);
  }, [filtered, tree, labels]);

  const selectedTreeId = kbSelectedTreeId(activeDocPath, selectedId);

  return (
    <div className="flex flex-col pb-2">
      <KbTree
        items={items}
        // Controlled so only the open doc / active meeting highlights — never a
        // clicked folder.
        selectedItemId={selectedTreeId}
        persistKey="sidebar-kb"
        className="px-2"
        onActivate={(m) => {
          if (m.kind === "file") openDoc(m.node.path);
          else if (m.kind === "meeting") void selectMeeting(m.meeting.id);
        }}
        onDropMove={(r) => {
          if (r.type === "entry") {
            requestCross(r.fromSection, r.toSection, () =>
              move(r.src, r.destDir),
            );
          } else {
            requestCross(r.fromSection, r.toSection, () =>
              void moveMeeting(r.meetingId, r.toSection, r.kbFolder),
            );
          }
        }}
        renderRow={(m) => <SidebarRow meta={m} actions={actions} />}
      />
      <KbNameDialog
        state={dialog}
        onClose={() => setDialog(null)}
        onSubmit={(name) => void submitDialog(name)}
      />
      {crossDialog}
    </div>
  );
}
