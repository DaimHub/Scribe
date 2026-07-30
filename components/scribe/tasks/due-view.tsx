"use client";

import { useMemo } from "react";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";
import type { TranslationKey } from "@/lib/i18n/dictionaries";
import {
  bucketByDue,
  taskKey,
  type DueBucketKey,
  type UnifiedTask,
} from "@/lib/tasks";
import { useTaskActions } from "./task-actions";
import { TaskRow } from "./task-row";

const BUCKET_LABEL_KEY: Record<DueBucketKey, TranslationKey> = {
  overdue: "tasks.group.overdue",
  today: "tasks.group.today",
  week: "tasks.group.thisWeek",
  later: "tasks.group.later",
  none: "tasks.group.noDate",
};

export function DueView({
  tasks,
  onOpenDetail,
}: {
  tasks: UnifiedTask[];
  onOpenDetail: (task: UnifiedTask) => void;
}) {
  const t = useT();
  const actions = useTaskActions();
  const buckets = useMemo(() => bucketByDue(tasks), [tasks]);

  return (
    <div className="flex flex-col gap-4">
      {buckets.map(({ key, items }) =>
        items.length === 0 ? null : (
          <div key={key} className="flex flex-col gap-1">
            <div className="flex items-baseline justify-between">
              <span
                className={cn(
                  "text-[11px] font-semibold uppercase tracking-wider",
                  key === "overdue" && "text-destructive",
                  key === "today" && "text-foreground",
                  key === "week" && "text-foreground/80",
                  (key === "later" || key === "none") &&
                    "text-muted-foreground",
                )}
              >
                {t(BUCKET_LABEL_KEY[key])}
              </span>
              <span className="font-mono text-[10px] text-muted-foreground">
                {items.length}
              </span>
            </div>
            <ul className="flex flex-col">
              {items.map((task, i) => (
                <TaskRow
                  key={taskKey(task)}
                  task={task}
                  actions={actions}
                  isLast={i === items.length - 1}
                  onOpenDetail={onOpenDetail}
                />
              ))}
            </ul>
          </div>
        ),
      )}
    </div>
  );
}
