"use client";

import { useDraggable } from "@dnd-kit/core";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";
import { Icon, CalendarIcon, NotesIcon } from "@/components/ui/icon";
import {
  PriorityBars,
  formatDueShort,
  isOverdue,
  priorityLabel,
} from "../task-controls";
import { SpeakerAvatar } from "../speaker-avatar";
import { taskKey, type UnifiedTask } from "@/lib/tasks";
import type { TaskActions } from "./task-actions";

/** Assignee bubble. Names are the identity in note files (no speaker ids), so
 *  the name doubles as the hue seed — same person, same color everywhere. */
export function AssigneeAvatar({
  name,
  className,
}: {
  name: string;
  className?: string;
}) {
  return (
    <SpeakerAvatar
      speakerId={name}
      displayName={name}
      className={cn("size-5 text-[9px] ring-0", className)}
    />
  );
}

/** Pure card body — rendered both in the droppable columns and inside the
 *  DragOverlay (which must not register a second draggable). */
export function TaskCardContent({
  task,
  className,
}: {
  task: UnifiedTask;
  className?: string;
}) {
  const t = useT();
  const overdue = isOverdue(task.dueAtMs, task.done);
  const hasChips = task.dueAtMs != null || task.tags.length > 0;

  return (
    <div
      className={cn(
        "flex flex-col gap-2 rounded-xl border bg-card p-3 shadow-xs transition-colors",
        className,
      )}
    >
      <div className="flex items-start gap-2 pr-5">
        {task.priority > 0 && (
          <PriorityBars
            level={task.priority}
            className="mt-1 shrink-0"
            label={priorityLabel(task.priority, t)}
          />
        )}
        <span
          className={cn(
            "line-clamp-3 min-w-0 flex-1 text-[13px] font-medium leading-snug break-words",
            task.done && "text-muted-foreground line-through",
          )}
        >
          {task.text}
        </span>
      </div>

      {task.notes && (
        <p className="line-clamp-2 whitespace-pre-line text-[11.5px] leading-relaxed text-muted-foreground">
          {task.notes}
        </p>
      )}

      {hasChips && (
        <div className="flex flex-wrap items-center gap-1">
          {task.dueAtMs != null && (
            <span
              className={cn(
                "inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium",
                overdue
                  ? "bg-destructive/10 text-destructive"
                  : "bg-muted text-muted-foreground",
              )}
            >
              <Icon icon={CalendarIcon} className="size-2.5" />
              {formatDueShort(task.dueAtMs)}
            </span>
          )}
          {task.tags.map((tag) => (
            <Badge
              key={tag}
              variant="secondary"
              className="px-1.5 py-0 text-[10px] font-medium"
            >
              {tag}
            </Badge>
          ))}
        </div>
      )}

      <div className="flex items-center gap-1.5 border-t pt-2 text-[10px] text-muted-foreground/80">
        {task.source === "meeting" ? (
          <>
            <Icon icon={CalendarIcon} className="size-3 shrink-0" />
            <span className="truncate">{task.meetingTitle}</span>
          </>
        ) : (
          <>
            <Icon icon={NotesIcon} className="size-3 shrink-0" />
            <span>{t("tasks.card.personal")}</span>
          </>
        )}
        {task.assignee && (
          <AssigneeAvatar name={task.assignee} className="ml-auto shrink-0" />
        )}
      </div>
    </div>
  );
}

export function TaskCard({
  task,
  actions,
  onOpen,
}: {
  task: UnifiedTask;
  actions: TaskActions;
  onOpen: (task: UnifiedTask) => void;
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: taskKey(task),
    data: { task },
  });
  return (
    <div
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      role="button"
      tabIndex={0}
      onClick={() => onOpen(task)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen(task);
        }
      }}
      className={cn(
        "group relative cursor-grab rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring",
        isDragging && "opacity-40",
      )}
    >
      {/* Done toggle sits above the drag/click surface. */}
      <span
        className="absolute right-2.5 top-2.5 z-10 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100"
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <Checkbox
          checked={task.done}
          onCheckedChange={(v) => void actions.setDone(task, !!v)}
        />
      </span>
      <TaskCardContent
        task={task}
        className="group-hover:border-foreground/20 group-hover:shadow-sm"
      />
    </div>
  );
}
