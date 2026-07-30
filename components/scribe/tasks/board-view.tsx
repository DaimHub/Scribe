"use client";

import { useMemo, useState } from "react";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  pointerWithin,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import { useScribe } from "@/lib/store";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { useT, type TranslateFn } from "@/lib/i18n";
import { Icon, PlusSignIcon } from "@/components/ui/icon";
import {
  boardComparator,
  taskKey,
  type TaskStatus,
  type UnifiedTask,
} from "@/lib/tasks";
import { useTaskActions, type TaskActions } from "./task-actions";
import { TaskCard, TaskCardContent } from "./task-card";

const COLUMNS: TaskStatus[] = ["todo", "doing", "done"];

export function statusLabel(status: TaskStatus, t: TranslateFn): string {
  return t(`tasks.status.${status}`);
}

export function BoardView({
  tasks,
  archivedCount,
  showArchived,
  onToggleArchived,
  onArchive,
  onOpenDetail,
}: {
  tasks: UnifiedTask[];
  archivedCount: number;
  showArchived: boolean;
  onToggleArchived: () => void;
  /** Present only when ≥1 personal task is archivable. */
  onArchive?: () => void;
  onOpenDetail: (task: UnifiedTask) => void;
}) {
  const actions = useTaskActions();
  const [active, setActive] = useState<UnifiedTask | null>(null);

  // A few px of travel before a drag begins, so plain clicks (open the detail
  // sheet, toggle the checkbox) don't get swallowed as drags.
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
  );

  const byStatus = useMemo(() => {
    const map: Record<TaskStatus, UnifiedTask[]> = {
      todo: [],
      doing: [],
      done: [],
    };
    for (const task of tasks) map[task.status].push(task);
    for (const status of COLUMNS) map[status].sort(boardComparator);
    return map;
  }, [tasks]);

  const onDragStart = (e: DragStartEvent) =>
    setActive((e.active.data.current?.task as UnifiedTask) ?? null);

  const onDragEnd = (e: DragEndEvent) => {
    const task = e.active.data.current?.task as UnifiedTask | undefined;
    const status = e.over?.data.current?.status as TaskStatus | undefined;
    // Moving a card only ever changes `status` — positional (index) identity
    // is untouched, so no refetch/reorder races. In-column order is the
    // boardComparator, not manual (v1).
    if (task && status && status !== task.status)
      void actions.update(task, { status });
    setActive(null);
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={pointerWithin}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragCancel={() => setActive(null)}
    >
      {/* Width comes from the page container so the columns line up with the
          header toolbar in every view. */}
      <div className="grid h-full w-full grid-cols-3 gap-3">
        {COLUMNS.map((status) => (
          <BoardColumn
            key={status}
            status={status}
            tasks={byStatus[status]}
            actions={actions}
            onOpenDetail={onOpenDetail}
            archivedCount={status === "done" ? archivedCount : 0}
            showArchived={showArchived}
            onToggleArchived={onToggleArchived}
            onArchive={status === "done" ? onArchive : undefined}
          />
        ))}
      </div>
      <DragOverlay dropAnimation={null}>
        {active ? (
          <TaskCardContent
            task={active}
            className="pointer-events-none w-64 border-foreground/20 shadow-lg"
          />
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}

function BoardColumn({
  status,
  tasks,
  actions,
  onOpenDetail,
  archivedCount,
  showArchived,
  onToggleArchived,
  onArchive,
}: {
  status: TaskStatus;
  tasks: UnifiedTask[];
  actions: TaskActions;
  onOpenDetail: (task: UnifiedTask) => void;
  archivedCount: number;
  showArchived: boolean;
  onToggleArchived: () => void;
  onArchive?: () => void;
}) {
  const t = useT();
  const { setNodeRef, isOver } = useDroppable({
    id: `col:${status}`,
    data: { status },
  });

  return (
    <section
      ref={setNodeRef}
      aria-label={statusLabel(status, t)}
      className={cn(
        "flex h-full min-h-0 flex-col rounded-xl border bg-muted/30 transition-colors",
        isOver && "border-primary/50 bg-primary/5 ring-1 ring-primary/30",
      )}
    >
      <header className="flex items-center gap-2 px-3 pb-2 pt-3">
        <span
          className={cn(
            "size-2 rounded-full",
            status === "todo" && "bg-muted-foreground/40",
            status === "doing" && "bg-primary",
            status === "done" && "bg-emerald-500",
          )}
          aria-hidden
        />
        <h3 className="text-[13px] font-semibold tracking-tight">
          {statusLabel(status, t)}
        </h3>
        <span className="ml-auto font-mono text-[11px] text-muted-foreground">
          {tasks.length}
        </span>
      </header>

      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-2 pb-2">
        {tasks.length === 0 && !isOver ? (
          <div className="rounded-lg border border-dashed px-3 py-8 text-center text-[11px] text-muted-foreground">
            {t("tasks.board.emptyColumn")}
          </div>
        ) : (
          tasks.map((task) => (
            <TaskCard
              key={taskKey(task)}
              task={task}
              actions={actions}
              onOpen={onOpenDetail}
            />
          ))
        )}
      </div>

      {status !== "done" ? (
        <QuickAdd status={status} />
      ) : (
        (archivedCount > 0 || onArchive) && (
          <footer className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t px-3 py-1.5 text-[11px] text-muted-foreground">
            {archivedCount > 0 && (
              <>
                <span>
                  {t("tasks.archived.count", { count: archivedCount })}
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-6 px-2 text-[11px]"
                  onClick={onToggleArchived}
                >
                  {showArchived
                    ? t("tasks.archived.hide")
                    : t("tasks.archived.show")}
                </Button>
              </>
            )}
            {onArchive && (
              <Button
                variant="ghost"
                size="sm"
                className="ml-auto h-6 px-2 text-[11px]"
                onClick={onArchive}
              >
                {t("tasks.archive.button")}
              </Button>
            )}
          </footer>
        )
      )}
    </section>
  );
}

function QuickAdd({ status }: { status: TaskStatus }) {
  const t = useT();
  const createPersonalTask = useScribe((s) => s.createPersonalTask);
  const [text, setText] = useState("");

  async function submit() {
    const trimmed = text.trim();
    if (!trimmed) return;
    // Board quick-adds create PERSONAL tasks (meeting items are created from
    // their meeting / the MCP). A plain todo stays status-key-free.
    await createPersonalTask(trimmed, null, {
      status: status === "doing" ? "doing" : undefined,
    });
    setText("");
  }

  return (
    <div className="flex items-center gap-1 border-t px-2 py-1.5">
      <Icon
        icon={PlusSignIcon}
        className="ml-1 size-3.5 shrink-0 text-muted-foreground"
      />
      <Input
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") void submit();
        }}
        placeholder={t("tasks.board.addPlaceholder")}
        className="h-7 border-none bg-transparent px-1 text-[12px] shadow-none focus-visible:ring-0"
      />
    </div>
  );
}
