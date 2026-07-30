"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";
import {
  Icon,
  CalendarIcon,
  Cancel01Icon,
  CheckCircleIcon,
  CopyIcon,
  NotesIcon,
  SquareArrowRightUpIcon,
  TrashBinTrashIcon,
  UserCircleIcon,
} from "@/components/ui/icon";
import { DueDatePicker, PriorityBars, priorityLabel } from "../task-controls";
import { statusLabel } from "./board-view";
import { AssigneeAvatar } from "./task-card";
import { TaskTitleInput } from "./task-title-input";
import type { TaskStatus, UnifiedTask } from "@/lib/tasks";
import { useTaskActions } from "./task-actions";

/** Right-side editor for one task. `task` must be the LIVE row resolved by
 *  the parent each render (identity is positional; the parent re-resolves it
 *  from the store so edits and deletes elsewhere stay consistent). */
export function TaskDetailSheet({
  task,
  allTags,
  onClose,
  onTextEdited,
}: {
  task: UnifiedTask | null;
  /** Distinct tags across all tasks, for suggestions. */
  allTags: string[];
  onClose: () => void;
  /** Notifies the parent so its text anchor follows our own edits. */
  onTextEdited: (next: string) => void;
}) {
  const t = useT();
  const actions = useTaskActions();

  return (
    <Sheet open={!!task} onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="right" className="w-[26rem] gap-0 sm:max-w-[26rem]">
        {task && (
          <TaskDetailBody
            key={`${task.source}#${task.meetingId ?? ""}#${task.index}`}
            task={task}
            allTags={allTags}
            onClose={onClose}
            onTextEdited={onTextEdited}
            actions={actions}
            t={t}
          />
        )}
      </SheetContent>
    </Sheet>
  );
}

function TaskDetailBody({
  task,
  allTags,
  onClose,
  onTextEdited,
  actions,
  t,
}: {
  task: UnifiedTask;
  allTags: string[];
  onClose: () => void;
  onTextEdited: (next: string) => void;
  actions: ReturnType<typeof useTaskActions>;
  t: ReturnType<typeof useT>;
}) {
  const [notes, setNotes] = useState(task.notes);
  const [editingNotes, setEditingNotes] = useState(false);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (!editingNotes) setNotes(task.notes);
  }, [task.notes, editingNotes]);

  function commitNotes() {
    setEditingNotes(false);
    if (notes !== task.notes) void actions.update(task, { notes });
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <SheetHeader className="border-b">
        <SheetTitle>{t("tasks.detail.title")}</SheetTitle>
        <SheetDescription className="flex items-center gap-1.5">
          {task.source === "meeting" ? (
            <button
              type="button"
              onClick={() => {
                onClose();
                actions.openMeeting(task);
              }}
              className="inline-flex min-w-0 items-center gap-1 hover:text-foreground hover:underline"
            >
              <Icon icon={CalendarIcon} className="size-3 shrink-0" />
              <span className="truncate">{task.meetingTitle}</span>
            </button>
          ) : (
            <span className="inline-flex items-center gap-1">
              <Icon icon={NotesIcon} className="size-3" />
              {t("tasks.card.personal")}
            </span>
          )}
        </SheetDescription>
      </SheetHeader>

      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-4">
        <Field label={t("tasks.detail.taskTitle")}>
          <TaskTitleInput
            value={task.text}
            ariaLabel={t("tasks.detail.taskTitle")}
            placeholder={t("tasks.detail.titlePlaceholder")}
            className={cn(
              "-mx-2 text-[15px] font-medium",
              task.done && "text-muted-foreground line-through",
            )}
            onCommit={(next) => {
              onTextEdited(next);
              void actions.update(task, { text: next });
            }}
          />
        </Field>

        <Field label={t("tasks.status.set")}>
          <ToggleGroup
            value={task.status}
            onValueChange={(vals) => {
              const next = vals[0] as TaskStatus | undefined;
              if (next && next !== task.status)
                void actions.update(task, { status: next });
            }}
            size="sm"
            className="w-full"
          >
            {(["todo", "doing", "done"] as const).map((s) => (
              <ToggleGroupItem key={s} value={s} className="flex-1">
                {statusLabel(s, t)}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </Field>

        <div className="grid grid-cols-2 gap-4">
          <Field label={t("tasks.filter.priority")}>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={(props) => (
                  <button
                    {...props}
                    type="button"
                    className="inline-flex items-center gap-1.5 self-start rounded-full border px-2 py-0.5 text-[12px] outline-none hover:bg-accent"
                  >
                    <PriorityBars level={task.priority} />
                    {priorityLabel(task.priority, t)}
                  </button>
                )}
              />
              <DropdownMenuContent align="start" className="min-w-40">
                <DropdownMenuRadioGroup
                  value={String(task.priority)}
                  onValueChange={(v) =>
                    void actions.update(task, { priority: Number(v) })
                  }
                >
                  {[3, 2, 1, 0].map((lvl) => (
                    <DropdownMenuRadioItem key={lvl} value={String(lvl)}>
                      <PriorityBars level={lvl} className="mr-1" />
                      {priorityLabel(lvl, t)}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </Field>

          <Field label={t("tasks.filter.due")}>
            <div className="flex">
              <DueDatePicker
                value={task.dueAtMs}
                onChange={(ms) => void actions.update(task, { dueAtMs: ms })}
                done={task.done}
              />
            </div>
          </Field>
        </div>

        {task.source === "meeting" && (
          <Field label={t("tasks.filter.assignee")}>
            <AssigneeNamePicker
              value={task.assignee}
              onChange={(name) => void actions.update(task, { assignee: name })}
            />
          </Field>
        )}

        <Field label={t("tasks.detail.tags")}>
          <TaskTagsInput
            tags={task.tags}
            suggestions={allTags}
            onChange={(tags) => void actions.update(task, { tags })}
          />
        </Field>

        <Field label={t("tasks.detail.notes")}>
          <Textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            onFocus={() => setEditingNotes(true)}
            onBlur={commitNotes}
            placeholder={t("tasks.detail.notesPlaceholder")}
            className="min-h-28 rounded-xl text-[13px] leading-relaxed"
          />
        </Field>

        {task.done && task.completedAt && (
          <div className="inline-flex items-center gap-1.5 text-[12px] text-muted-foreground">
            <Icon icon={CheckCircleIcon} className="size-3.5 text-emerald-500" />
            {t("tasks.detail.completedAt", {
              date: new Date(
                `${task.completedAt}T00:00:00`,
              ).toLocaleDateString(),
            })}
          </div>
        )}
      </div>

      <div className="flex items-center gap-1.5 border-t p-3">
        {task.source === "meeting" && (
          <>
            <Button
              variant="outline"
              size="sm"
              className="min-w-0"
              onClick={() => {
                onClose();
                actions.openMeeting(task);
              }}
            >
              <Icon icon={SquareArrowRightUpIcon} className="size-3.5" />
              <span className="truncate">{t("tasks.openMeeting")}</span>
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="min-w-0"
              onClick={() => void actions.duplicate(task)}
            >
              <Icon icon={CopyIcon} className="size-3.5" />
              <span className="truncate">{t("tasks.duplicate")}</span>
            </Button>
          </>
        )}
        {/* Icon-only: the labelled variant overflows the sheet in the longer
            locales once the meeting actions are present. */}
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t("tasks.delete")}
          title={t("tasks.delete")}
          className="ml-auto shrink-0 text-destructive hover:text-destructive"
          onClick={() => {
            onClose();
            void actions.remove(task);
          }}
        >
          <Icon icon={TrashBinTrashIcon} className="size-3.5" />
        </Button>
      </div>
    </div>
  );
}

function Field({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
        {label}
      </span>
      {children}
    </div>
  );
}

/** Assignee picker over the voice-library people, by display NAME (the note
 *  files store names, not ids). Keeps an unknown current name selectable. */
function AssigneeNamePicker({
  value,
  onChange,
}: {
  value: string | null;
  onChange: (name: string | null) => void;
}) {
  const t = useT();
  const [names, setNames] = useState<string[]>([]);
  useEffect(() => {
    let cancelled = false;
    void window.scribe.voice.listPeople().then((people) => {
      if (cancelled) return;
      setNames(
        [...new Set(people.map((p) => p.display_name))].sort((a, b) =>
          a.localeCompare(b),
        ),
      );
    });
    return () => {
      cancelled = true;
    };
  }, []);
  const options = useMemo(
    () => (value && !names.includes(value) ? [value, ...names] : names),
    [names, value],
  );
  const NONE = "__none__";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={(props) => (
          <button
            {...props}
            type="button"
            className="inline-flex max-w-full items-center gap-1.5 self-start rounded-full border py-0.5 pl-1 pr-2.5 text-[12px] outline-none hover:bg-accent"
          >
            {value ? (
              <>
                <AssigneeAvatar name={value} />
                <span className="truncate">{value}</span>
              </>
            ) : (
              <>
                <Icon
                  icon={UserCircleIcon}
                  className="ml-1 size-3.5 text-muted-foreground"
                />
                <span className="text-muted-foreground">
                  {t("notes.unassigned")}
                </span>
              </>
            )}
          </button>
        )}
      />
      <DropdownMenuContent align="start" className="min-w-44">
        <DropdownMenuRadioGroup
          value={value ?? NONE}
          onValueChange={(v) => onChange(v === NONE ? null : v)}
        >
          <DropdownMenuRadioItem value={NONE}>
            {t("notes.unassigned")}
          </DropdownMenuRadioItem>
          {options.length > 0 && <DropdownMenuSeparator />}
          {options.map((name) => (
            <DropdownMenuRadioItem key={name} value={name}>
              {name}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Free-string tag editor: removable pills + an input (Enter adds, native
 *  datalist provides suggestions). Tags are plain strings in the note file —
 *  deliberately NOT the SQLite meeting-tag system. */
function TaskTagsInput({
  tags,
  suggestions,
  onChange,
}: {
  tags: string[];
  suggestions: string[];
  onChange: (tags: string[]) => void;
}) {
  const t = useT();
  const [draft, setDraft] = useState("");
  const listId = "task-tags-suggestions";

  function add() {
    const tag = draft.trim();
    if (!tag) return;
    setDraft("");
    if (tags.includes(tag)) return;
    onChange([...tags, tag]);
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-input bg-input/30 px-2 py-1.5">
      {tags.map((tag) => (
        <Badge key={tag} variant="secondary" className="gap-1 pr-1">
          {tag}
          <button
            type="button"
            aria-label={t("common.delete")}
            onClick={() => onChange(tags.filter((x) => x !== tag))}
            className="rounded-full p-0.5 hover:bg-foreground/10"
          >
            <Icon icon={Cancel01Icon} className="size-2.5" />
          </button>
        </Badge>
      ))}
      <input
        value={draft}
        list={listId}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            add();
          }
          if (e.key === "Backspace" && !draft && tags.length)
            onChange(tags.slice(0, -1));
        }}
        onBlur={add}
        placeholder={t("tasks.detail.tagsPlaceholder")}
        className="h-6 min-w-24 flex-1 bg-transparent text-[12px] outline-none placeholder:text-muted-foreground"
      />
      <datalist id={listId}>
        {suggestions
          .filter((s) => !tags.includes(s))
          .map((s) => (
            <option key={s} value={s} />
          ))}
      </datalist>
    </div>
  );
}
