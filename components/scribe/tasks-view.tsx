"use client";

import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import { useScribe } from "@/lib/store";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";
import {
  Icon,
  CalendarIcon,
  ChartSquareIcon,
  ChecklistMinimalisticIcon,
  HistoryIcon,
  ListIcon,
  MagniferIcon,
  PlusSignIcon,
  TagIcon,
  UserCircleIcon,
  WidgetIcon,
} from "@/components/ui/icon";
import {
  FilterPill,
  PriorityBars,
  dueFilterLabel,
  matchesDueFilter,
  priorityLabel,
  type DueFilter,
} from "./task-controls";
import { ViewHeader } from "./view-header";
import {
  DONE_AGE_DAYS,
  toUnifiedTasks,
  type UnifiedTask,
} from "@/lib/tasks";
import { ListView } from "./tasks/list-view";
import { DueView } from "./tasks/due-view";
import { TaskDetailSheet } from "./tasks/task-detail-sheet";

// Keeps @dnd-kit out of the initial chunk — it loads when the board first
// opens.
const BoardView = lazy(() =>
  import("./tasks/board-view").then((m) => ({ default: m.BoardView })),
);

type Filter = "open" | "done" | "all";
type ViewMode = "board" | "list" | "due";

const VIEW_MODE_KEY = "scribe:tasksViewMode";
const VIEW_MODES: ViewMode[] = ["board", "list", "due"];

function readStoredViewMode(): ViewMode {
  if (typeof window === "undefined") return "board";
  const v = window.localStorage.getItem(VIEW_MODE_KEY);
  return VIEW_MODES.includes(v as ViewMode) ? (v as ViewMode) : "board";
}

/** Positional pointer to a task, kept while the detail sheet is open; the
 *  live row is re-resolved from the store every render. `text` anchors the
 *  identity: positional indices shift when an out-of-process edit inserts or
 *  deletes items, and without the anchor the sheet would silently swap to
 *  whatever task lands on the same index (and mid-edit blurs would write one
 *  task's drafts onto another). */
interface TaskRef {
  source: "personal" | "meeting";
  meetingId?: string;
  index: number;
  text: string;
}

export function TasksView() {
  const personalRaw = useScribe((s) => s.personalTasks);
  const meetingTasksRaw = useScribe((s) => s.allMeetingTasks);
  const loadPersonal = useScribe((s) => s.loadPersonalTasks);
  const loadMeetingTasks = useScribe((s) => s.loadAllMeetingTasks);
  const createPersonal = useScribe((s) => s.createPersonalTask);
  const archiveDone = useScribe((s) => s.archiveDonePersonalTasks);
  const refreshTick = useScribe((s) => s.refreshTick);

  const t = useT();
  const [viewMode, setViewMode] = useState<ViewMode>(readStoredViewMode);
  useEffect(() => {
    window.localStorage.setItem(VIEW_MODE_KEY, viewMode);
  }, [viewMode]);

  const [filter, setFilter] = useState<Filter>("open");
  const [showArchived, setShowArchived] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [newText, setNewText] = useState("");
  const [detailRef, setDetailRef] = useState<TaskRef | null>(null);

  // Filter state. `assignee` is "all", "me", or an assignee display name.
  const [assignee, setAssignee] = useState<string>("all");
  const [priority, setPriority] = useState<string>("all"); // all | "0".."3"
  const [due, setDue] = useState<DueFilter>("all");
  const [tag, setTag] = useState<string>("all");
  const [query, setQuery] = useState("");

  // The "me" identity = the single is_me person in the voice library.
  const [meId, setMeId] = useState<string | null>(null);
  const [meName, setMeName] = useState<string | null>(null);

  useEffect(() => {
    void loadPersonal();
    void loadMeetingTasks();
  }, [loadPersonal, loadMeetingTasks]);

  const loadMe = useCallback(async () => {
    const people = await window.scribe.voice.listPeople();
    const me = people.find((p) => p.is_me === 1) ?? null;
    setMeId(me?.id ?? null);
    setMeName(me?.display_name ?? null);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadMe();
  }, [loadMe, refreshTick]);

  // Re-pull "me" when the voice library changes (mark/unmark me, renames).
  useEffect(() => {
    const unsub = window.scribe.voice.onLibraryChanged(() => {
      void loadMe();
    });
    return unsub;
  }, [loadMe]);

  const unified = useMemo(
    () => toUnifiedTasks(personalRaw, meetingTasksRaw),
    [personalRaw, meetingTasksRaw],
  );

  // Options derived from the unfiltered list so an active selection stays
  // listed regardless of the other filters.
  const assigneeOptions = useMemo(() => {
    const names = new Set<string>();
    for (const task of unified) {
      if (task.assignee && task.assignee !== meName) names.add(task.assignee);
    }
    return [...names].sort((a, b) => a.localeCompare(b));
  }, [unified, meName]);

  const tagOptions = useMemo(() => {
    const tags = new Set<string>();
    for (const task of unified) for (const tg of task.tags) tags.add(tg);
    return [...tags].sort((a, b) => a.localeCompare(b));
  }, [unified]);

  const q = query.trim().toLowerCase();

  // One filter pipeline for both sources. Personal tasks are inherently the
  // user's own: they pass "all"/"me" and are hidden only under a specific
  // other person.
  const scoped = useMemo(() => {
    return unified.filter((task) => {
      if (assignee === "me") {
        if (task.source === "meeting" && !isMine(task, meName)) return false;
      } else if (assignee !== "all") {
        if (task.source === "personal") return false;
        if (task.assignee !== assignee) return false;
      }
      if (priority !== "all" && task.priority !== Number(priority))
        return false;
      if (tag !== "all" && !task.tags.includes(tag)) return false;
      if (!matchesDueFilter(task.dueAtMs, due)) return false;
      if (q) {
        const inText = task.text.toLowerCase().includes(q);
        const inMeeting =
          task.meetingTitle?.toLowerCase().includes(q) ?? false;
        if (!inText && !inMeeting) return false;
      }
      return true;
    });
  }, [unified, assignee, priority, tag, due, q, meName]);

  // Anti-accumulation: aged done tasks are "archived" — hidden everywhere
  // behind the counter + toggle (pure UI, nothing is written).
  const archivedCount = useMemo(
    () => scoped.filter((x) => x.archived).length,
    [scoped],
  );
  // The physical archive action only ever touches PERSONAL tasks, whatever
  // the current filters — count them from the unfiltered list.
  const archivablePersonalCount = useMemo(
    () =>
      unified.filter((x) => x.source === "personal" && x.archived).length,
    [unified],
  );
  const visible = useMemo(
    () => (showArchived ? scoped : scoped.filter((x) => !x.archived)),
    [scoped, showArchived],
  );

  // Counts reflect the active filter scope, so the open/done/all badges show
  // how many fall in each state within the current filters.
  const counts = useMemo(() => {
    const open = visible.filter((x) => !x.done).length;
    return { open, done: visible.length - open, all: visible.length };
  }, [visible]);

  // The board partitions by status itself; open/done/all applies to list/due.
  const filtered = useMemo(
    () =>
      viewMode === "board" || filter === "all"
        ? visible
        : visible.filter((x) => (filter === "done" ? x.done : !x.done)),
    [visible, filter, viewMode],
  );

  const detailTask = useMemo<UnifiedTask | null>(() => {
    if (!detailRef) return null;
    const candidate =
      unified.find(
        (task) =>
          task.source === detailRef.source &&
          task.index === detailRef.index &&
          (detailRef.source === "personal" ||
            task.meetingId === detailRef.meetingId),
      ) ?? null;
    // Text anchor: if the task at this position no longer matches, it was
    // shifted or rewritten under us — close rather than swap.
    return candidate && candidate.text === detailRef.text ? candidate : null;
  }, [unified, detailRef]);

  // A ref that no longer resolves is dead — drop it, or the sheet would
  // spontaneously reopen on a future task landing at the same index.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (detailRef && !detailTask) setDetailRef(null);
  }, [detailRef, detailTask]);

  const openDetail = useCallback((task: UnifiedTask) => {
    setDetailRef({
      source: task.source,
      meetingId: task.meetingId,
      index: task.index,
      text: task.text,
    });
  }, []);

  // The sheet's own text edits move the anchor with them.
  const onDetailTextEdited = useCallback((next: string) => {
    setDetailRef((r) => (r ? { ...r, text: next } : r));
  }, []);

  const filtersActive =
    assignee !== "all" ||
    priority !== "all" ||
    due !== "all" ||
    tag !== "all" ||
    q !== "";
  const noResults = filtered.length === 0;

  function resetFilters() {
    setAssignee("all");
    setPriority("all");
    setDue("all");
    setTag("all");
    setQuery("");
  }

  async function onAdd() {
    if (!newText.trim()) return;
    await createPersonal(newText, null);
    setNewText("");
  }

  const assigneeLabel =
    assignee === "me" ? t("tasks.filter.me") : assignee;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* One fixed width + one fixed set of rows for every view: anything
          view-specific (quick-add, archived strip) lives in the body, so
          switching views never resizes or reflows the header. */}
      <ViewHeader
        icon={ChecklistMinimalisticIcon}
        title={t("tasks.title")}
        className="max-w-6xl"
      >
        <div className="mt-5 flex flex-wrap items-center gap-3">
          <ToggleGroup
            value={viewMode}
            onValueChange={(vals) => {
              const next = vals[0] as ViewMode | undefined;
              if (next) setViewMode(next);
            }}
            size="sm"
          >
            <ToggleGroupItem value="board" aria-label={t("tasks.view.board")}>
              <Icon icon={WidgetIcon} className="size-3.5" />
              {t("tasks.view.board")}
            </ToggleGroupItem>
            <ToggleGroupItem value="list" aria-label={t("tasks.view.list")}>
              <Icon icon={ListIcon} className="size-3.5" />
              {t("tasks.view.list")}
            </ToggleGroupItem>
            <ToggleGroupItem value="due" aria-label={t("tasks.view.due")}>
              <Icon icon={CalendarIcon} className="size-3.5" />
              {t("tasks.view.due")}
            </ToggleGroupItem>
          </ToggleGroup>

          {viewMode !== "board" && (
            <ToggleGroup
              value={filter}
              onValueChange={(vals) => {
                const next = vals[0] as Filter | undefined;
                if (next) setFilter(next);
              }}
              size="sm"
            >
              <ToggleGroupItem value="open" aria-label={t("tasks.toggle.open")}>
                {t("tasks.toggle.open")}
                <Badge variant="secondary" className="ml-1 px-1.5 py-0">
                  {counts.open}
                </Badge>
              </ToggleGroupItem>
              <ToggleGroupItem value="done" aria-label={t("tasks.toggle.done")}>
                {t("tasks.toggle.done")}
                <Badge variant="secondary" className="ml-1 px-1.5 py-0">
                  {counts.done}
                </Badge>
              </ToggleGroupItem>
              <ToggleGroupItem value="all" aria-label={t("tasks.toggle.all")}>
                {t("tasks.toggle.all")}
                <Badge variant="secondary" className="ml-1 px-1.5 py-0">
                  {counts.all}
                </Badge>
              </ToggleGroupItem>
            </ToggleGroup>
          )}
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <FilterPill
            icon={UserCircleIcon}
            active={assignee !== "all"}
            label={
              assignee !== "all" ? assigneeLabel : t("tasks.filter.assignee")
            }
            onClear={() => setAssignee("all")}
          >
            <DropdownMenuRadioGroup
              value={assignee}
              onValueChange={(v) => setAssignee(v as string)}
            >
              <DropdownMenuRadioItem value="all">
                {t("tasks.filter.anyone")}
              </DropdownMenuRadioItem>
              {meId && (
                <DropdownMenuRadioItem value="me">
                  {t("tasks.filter.me")}
                </DropdownMenuRadioItem>
              )}
              {assigneeOptions.length > 0 && <DropdownMenuSeparator />}
              {assigneeOptions.map((name) => (
                <DropdownMenuRadioItem key={name} value={name}>
                  {name}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </FilterPill>

          <FilterPill
            icon={ChartSquareIcon}
            active={priority !== "all"}
            label={
              priority === "all"
                ? t("tasks.filter.priority")
                : priorityLabel(Number(priority), t)
            }
            onClear={() => setPriority("all")}
          >
            <DropdownMenuRadioGroup value={priority} onValueChange={setPriority}>
              <DropdownMenuRadioItem value="all">
                {t("tasks.filter.priorityAny")}
              </DropdownMenuRadioItem>
              {[3, 2, 1, 0].map((lvl) => (
                <DropdownMenuRadioItem key={lvl} value={String(lvl)}>
                  <PriorityBars level={lvl} className="mr-1" />
                  {priorityLabel(lvl, t)}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </FilterPill>

          <FilterPill
            icon={CalendarIcon}
            active={due !== "all"}
            label={due === "all" ? t("tasks.filter.due") : dueFilterLabel(due, t)}
            onClear={() => setDue("all")}
          >
            <DropdownMenuRadioGroup
              value={due}
              onValueChange={(v) => setDue(v as DueFilter)}
            >
              <DropdownMenuRadioItem value="all">
                {t("tasks.filter.dueAny")}
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="overdue">
                {t("tasks.group.overdue")}
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="today">
                {t("tasks.group.today")}
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="week">
                {t("tasks.group.thisWeek")}
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="none">
                {t("tasks.group.noDate")}
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </FilterPill>

          {tagOptions.length > 0 && (
            <FilterPill
              icon={TagIcon}
              active={tag !== "all"}
              label={tag === "all" ? t("tasks.filter.tags") : tag}
              onClear={() => setTag("all")}
            >
              <DropdownMenuRadioGroup value={tag} onValueChange={setTag}>
                <DropdownMenuRadioItem value="all">
                  {t("tasks.filter.tagsAny")}
                </DropdownMenuRadioItem>
                <DropdownMenuSeparator />
                {tagOptions.map((tg) => (
                  <DropdownMenuRadioItem key={tg} value={tg}>
                    {tg}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </FilterPill>
          )}

          {filtersActive && (
            <Button
              variant="ghost"
              size="sm"
              onClick={resetFilters}
              className="h-8 text-muted-foreground"
            >
              {t("tasks.filter.reset")}
            </Button>
          )}

          <div className="relative ml-auto">
            <Icon
              icon={MagniferIcon}
              className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("tasks.filter.search")}
              className="h-8 w-44 pl-8 text-[13px]"
            />
          </div>
        </div>

      </ViewHeader>

      {viewMode === "board" ? (
        <div className="mx-auto min-h-0 w-full max-w-6xl flex-1 px-8 pb-6">
          <Suspense fallback={<BoardFallback />}>
            <BoardView
              tasks={filtered}
              archivedCount={archivedCount}
              showArchived={showArchived}
              onToggleArchived={() => setShowArchived((v) => !v)}
              onArchive={
                archivablePersonalCount > 0
                  ? () => setArchiveOpen(true)
                  : undefined
              }
              onOpenDetail={openDetail}
            />
          </Suspense>
        </div>
      ) : (
        <ScrollArea className="min-h-0 flex-1">
          <div className="mx-auto flex w-full max-w-6xl flex-col gap-4 px-8 pb-16">
            <div className="flex items-center gap-2">
              <Input
                value={newText}
                onChange={(e) => setNewText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void onAdd();
                }}
                placeholder={t("tasks.personal.placeholder")}
                className="h-9 text-sm"
              />
              <Button onClick={() => void onAdd()} disabled={!newText.trim()}>
                <Icon icon={PlusSignIcon} className="size-3.5" />
                {t("common.add")}
              </Button>
            </div>

            {(archivedCount > 0 || archivablePersonalCount > 0) && (
              <div className="flex items-center gap-2 text-[12px] text-muted-foreground">
                <Icon icon={HistoryIcon} className="size-3.5" />
                {archivedCount > 0 && (
                  <>
                    <span>
                      {t("tasks.archived.count", { count: archivedCount })}
                    </span>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-6 px-2 text-[12px]"
                      onClick={() => setShowArchived((v) => !v)}
                    >
                      {showArchived
                        ? t("tasks.archived.hide")
                        : t("tasks.archived.show")}
                    </Button>
                  </>
                )}
                {archivablePersonalCount > 0 && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-6 px-2 text-[12px]"
                    onClick={() => setArchiveOpen(true)}
                  >
                    {t("tasks.archive.button")}
                  </Button>
                )}
              </div>
            )}

            <div className="mt-2">
              {noResults ? (
                filtersActive ? (
                  <NoResults onReset={resetFilters} />
                ) : (
                  <EmptyState />
                )
              ) : viewMode === "list" ? (
                <ListView tasks={filtered} onOpenDetail={openDetail} />
              ) : (
                <DueView tasks={filtered} onOpenDetail={openDetail} />
              )}
            </div>
          </div>
        </ScrollArea>
      )}

      <TaskDetailSheet
        task={detailTask}
        allTags={tagOptions}
        onClose={() => setDetailRef(null)}
        onTextEdited={onDetailTextEdited}
      />

      <Dialog open={archiveOpen} onOpenChange={setArchiveOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("tasks.archive.confirmTitle")}</DialogTitle>
            <DialogDescription>
              {t("tasks.archive.confirmDesc", { days: DONE_AGE_DAYS })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setArchiveOpen(false)}>
              {t("common.cancel")}
            </Button>
            <Button
              onClick={() => {
                setArchiveOpen(false);
                void archiveDone();
              }}
            >
              {t("tasks.archive.confirmCta", {
                count: archivablePersonalCount,
              })}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// A meeting action item is "mine" when its assignee display name matches the
// is_me person's name (files store names, not ids).
function isMine(task: UnifiedTask, meName: string | null): boolean {
  return !!(
    meName &&
    task.assignee &&
    task.assignee.toLowerCase() === meName.toLowerCase()
  );
}

function BoardFallback() {
  return (
    <div className="grid h-full w-full grid-cols-3 gap-3">
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} className="h-full rounded-xl" />
      ))}
    </div>
  );
}

function EmptyState() {
  const t = useT();
  return (
    <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed bg-muted/20 px-6 py-16 text-center">
      <div className="flex size-11 items-center justify-center rounded-2xl border text-muted-foreground">
        <Icon icon={ChecklistMinimalisticIcon} className="size-5" />
      </div>
      <div className="text-sm font-semibold">{t("tasks.personal.empty")}</div>
    </div>
  );
}

function NoResults({ onReset }: { onReset: () => void }) {
  const t = useT();
  return (
    <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed bg-muted/20 px-6 py-16 text-center">
      <div className="flex size-11 items-center justify-center rounded-2xl border text-muted-foreground">
        <Icon icon={MagniferIcon} className="size-5" />
      </div>
      <div className="text-sm font-semibold">{t("tasks.empty.title")}</div>
      <div className="max-w-xs text-[12px] text-muted-foreground">
        {t("tasks.empty.desc")}
      </div>
      <Button variant="outline" size="sm" onClick={onReset} className="mt-1">
        {t("tasks.filter.reset")}
      </Button>
    </div>
  );
}
