"use client";

import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";
import {
  Icon,
  CalendarIcon,
  CopyIcon,
  MenuDotsIcon,
  PenIcon,
  TrashBinTrashIcon,
} from "@/components/ui/icon";
import { DueDatePicker, PriorityPicker } from "../task-controls";
import { statusLabel } from "./board-view";
import { AssigneeAvatar } from "./task-card";
import { TaskTitleInput } from "./task-title-input";
import type { TaskStatus, UnifiedTask } from "@/lib/tasks";
import type { TaskActions } from "./task-actions";

/** One task in the List / Due views — the per-meeting TaskItem generalized to
 *  UnifiedTask (personal + meeting) with a status chip. Rich edits (tags,
 *  notes, assignee) live in the detail sheet. */
export function TaskRow({
  task,
  actions,
  isLast,
  onOpenDetail,
  showMeeting = true,
}: {
  task: UnifiedTask;
  actions: TaskActions;
  isLast: boolean;
  onOpenDetail: (task: UnifiedTask) => void;
  showMeeting?: boolean;
}) {
  const t = useT();
  const [editing, setEditing] = useState(false);
  // Text captured when the edit began: positional identity means an external
  // index shift can put a DIFFERENT task under this row while the user types;
  // never commit a draft onto a task other than the one it was typed for.
  const [baseline, setBaseline] = useState(task.text);

  function commit(next: string) {
    setEditing(false);
    if (next !== task.text && task.text === baseline)
      void actions.update(task, { text: next });
  }

  return (
    <li
      className={cn(
        "group flex items-start gap-2.5 px-1 py-2.5",
        !isLast && "border-b",
      )}
    >
      <div className="mt-0.5">
        <PriorityPicker
          value={task.priority}
          onChange={(v) => void actions.update(task, { priority: v })}
        />
      </div>
      <Checkbox
        checked={task.done}
        onCheckedChange={(v) => void actions.setDone(task, !!v)}
        className="mt-1 shrink-0"
      />
      {/* Rows span the full page width (so the header never resizes between
          views), but the text column stays at a readable measure. */}
      <div className="min-w-0 flex-1 max-w-3xl">
        {editing ? (
          <TaskTitleInput
            autoFocus
            value={task.text}
            ariaLabel={t("tasks.detail.taskTitle")}
            className="-mx-2 text-[14px]"
            onCommit={commit}
            onCancel={() => setEditing(false)}
          />
        ) : (
          <button
            type="button"
            onClick={() => {
              setBaseline(task.text);
              setEditing(true);
            }}
            className={cn(
              "block w-full text-left text-[14px] leading-snug break-words",
              task.done && "text-muted-foreground line-through",
            )}
          >
            {task.text}
          </button>
        )}
        {task.notes && (
          <p className="mt-1 line-clamp-2 whitespace-pre-line text-[12px] leading-relaxed text-muted-foreground">
            {task.notes}
          </p>
        )}
        {(task.tags.length > 0 ||
          task.assignee ||
          (showMeeting && task.source === "meeting")) && (
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
            {task.tags.map((tag) => (
              <Badge
                key={tag}
                variant="secondary"
                className="px-1.5 py-0 text-[10px] font-medium"
              >
                {tag}
              </Badge>
            ))}
            {task.assignee && (
              <span className="inline-flex items-center gap-1">
                <AssigneeAvatar name={task.assignee} className="size-4 text-[8px]" />
                {task.assignee}
              </span>
            )}
            {showMeeting && task.source === "meeting" && (
              <button
                type="button"
                onClick={() => actions.openMeeting(task)}
                className="inline-flex min-w-0 items-center gap-1 hover:text-foreground hover:underline"
                title={t("tasks.openMeeting")}
              >
                <Icon icon={CalendarIcon} className="size-3 shrink-0" />
                <span className="truncate">{task.meetingTitle}</span>
              </button>
            )}
          </div>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <StatusChip
          value={task.status}
          onChange={(s) => void actions.update(task, { status: s })}
        />
        <DueDatePicker
          value={task.dueAtMs}
          onChange={(ms) => void actions.update(task, { dueAtMs: ms })}
          done={task.done}
        />
        <DropdownMenu>
          <DropdownMenuTrigger
            render={(props) => (
              <button
                {...props}
                type="button"
                aria-label={t("tasks.more")}
                className="flex size-7 items-center justify-center rounded-md text-muted-foreground opacity-0 outline-none group-hover:opacity-100 focus-visible:opacity-100 hover:bg-accent aria-expanded:opacity-100"
              >
                <Icon icon={MenuDotsIcon} className="size-4" />
              </button>
            )}
          />
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => onOpenDetail(task)}>
              <Icon icon={PenIcon} className="size-4" />
              {t("tasks.detail.openDetails")}
            </DropdownMenuItem>
            {task.source === "meeting" && (
              <DropdownMenuItem onClick={() => void actions.duplicate(task)}>
                <Icon icon={CopyIcon} className="size-4" />
                {t("tasks.duplicate")}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem
              variant="destructive"
              onClick={() => void actions.remove(task)}
            >
              <Icon icon={TrashBinTrashIcon} className="size-4" />
              {t("tasks.delete")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </li>
  );
}

function StatusChip({
  value,
  onChange,
}: {
  value: TaskStatus;
  onChange: (s: TaskStatus) => void;
}) {
  const t = useT();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={(props) => (
          <button
            {...props}
            type="button"
            aria-label={t("tasks.status.set")}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[12px] outline-none hover:bg-accent",
              value === "todo" && "text-muted-foreground",
              value === "doing" && "border-primary/40 text-primary",
              value === "done" && "border-emerald-500/40 text-emerald-600 dark:text-emerald-400",
            )}
          >
            <span
              className={cn(
                "size-1.5 rounded-full",
                value === "todo" && "bg-muted-foreground/50",
                value === "doing" && "bg-primary",
                value === "done" && "bg-emerald-500",
              )}
              aria-hidden
            />
            {statusLabel(value, t)}
          </button>
        )}
      />
      <DropdownMenuContent align="end" className="min-w-36">
        <DropdownMenuRadioGroup
          value={value}
          onValueChange={(v) => onChange(v as TaskStatus)}
        >
          {(["todo", "doing", "done"] as const).map((s) => (
            <DropdownMenuRadioItem key={s} value={s}>
              {statusLabel(s, t)}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
