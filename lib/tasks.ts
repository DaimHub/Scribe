import type {
  IndexedActionItem,
  NoteActionItem,
  TaskPatch,
  TaskStatus,
} from "@/lib/scribe-global";

/**
 * Renderer-side task helpers for the Tasks page (board / list / due views).
 *
 * The done/status/completed_at coupling below MIRRORS the writers
 * (electron/services/kb-store.ts and mcp-server/src/kb-notes.ts,
 * applyDoneTransition/applyTaskPatch) so optimistic patches predict exactly
 * what the main process will persist — keep them in sync. These helpers never
 * write files; they only shape store state.
 */

export type { TaskPatch, TaskStatus };

/** Local calendar date (YYYY-MM-DD) — mirror of kb-store.ts todayISO. */
export function todayISO(): string {
  const d = new Date();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

/** Effective status of an item; legacy items carry only `done`. Hand-edited
 *  YAML may hold anything ("Done", "in progress", a boolean…) — non-literal
 *  values fall back to the done flag so junk never reaches the views.
 *  Mirror of kb-store.ts deriveStatus. */
export function deriveStatus(item: {
  status?: TaskStatus;
  done?: boolean;
}): TaskStatus {
  const s = item.status;
  if (s === "todo" || s === "doing" || s === "done") return s;
  return item.done ? "done" : "todo";
}

/** Normalize a completed_at value to YYYY-MM-DD, or null when absent or
 *  unparseable. Writers emit quoted strings, but a hand-written unquoted
 *  YAML date becomes a JS Date main-side and a full ISO string after the
 *  index's JSON round-trip — accept all three.
 *  Mirror of kb-store.ts normalizeCompletedAt. */
export function normalizeCompletedAt(v: unknown): string | null {
  const d =
    v instanceof Date
      ? v
      : typeof v === "string" && v
        ? new Date(v.length <= 10 ? `${v}T00:00:00` : v)
        : null;
  if (!d || Number.isNaN(d.getTime())) return null;
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

/** The store patch a done/status change will produce once the main process
 *  applies applyDoneTransition — same semantics: status wins over done,
 *  completed_at stamped once on completion, cleared on reopen. */
export function expandDonePatch(
  item: NoteActionItem,
  next: { done?: boolean; status?: TaskStatus },
): Partial<NoteActionItem> {
  const target =
    next.status ??
    (next.done === undefined ? undefined : next.done ? "done" : "todo");
  if (target === undefined) return {};
  if (target === "done") {
    return {
      done: true,
      status: "done",
      completed_at: item.completed_at ?? todayISO(),
    };
  }
  return { done: false, status: target, completed_at: undefined };
}

/** The store patch a TaskPatch will produce (mirror of applyTaskPatch,
 *  including the dueAtMs→due conversion the IPC handlers perform). */
export function expandTaskPatch(
  item: NoteActionItem,
  patch: TaskPatch,
): Partial<NoteActionItem> {
  const out: Partial<NoteActionItem> = {};
  if (patch.text !== undefined) out.text = patch.text;
  if (patch.priority !== undefined) out.priority = patch.priority;
  if (patch.dueAtMs !== undefined)
    out.due = patch.dueAtMs
      ? new Date(patch.dueAtMs).toISOString().slice(0, 10)
      : null;
  if (patch.assignee !== undefined) out.assignee = patch.assignee;
  if (patch.tags !== undefined)
    out.tags = patch.tags.length ? patch.tags : undefined;
  if (patch.notes !== undefined)
    out.notes = patch.notes.trim() ? patch.notes : undefined;
  return {
    ...out,
    ...expandDonePatch(item, { done: patch.done, status: patch.status }),
  };
}

/** Done tasks older than this many days are "archived": hidden behind a
 *  toggle. Mirror of kb-store.ts DONE_AGE_DAYS. */
export const DONE_AGE_DAYS = 14;

/** Whether a done item has aged out of the visible lists. Legacy done items
 *  without a `completed_at` stamp count as aged immediately; a stamp that is
 *  present but unparseable keeps the item VISIBLE (never hide or physically
 *  archive on a value we can't date).
 *  Mirror of kb-store.ts isAgedDone. */
export function isAgedDone(
  item: { done?: boolean; completed_at?: string | null },
  todayIso: string = todayISO(),
): boolean {
  if (!item.done) return false;
  if (item.completed_at == null) return true;
  const stamp = normalizeCompletedAt(item.completed_at);
  if (!stamp) return false;
  const doneAt = new Date(`${stamp}T00:00:00`);
  const today = new Date(`${todayIso}T00:00:00`);
  return today.getTime() - doneAt.getTime() > DONE_AGE_DAYS * 86_400_000;
}

/** A task from either source, flattened for the unified Tasks page. Identity
 *  stays positional: (source, meetingId?, index) — the same keys the IPC
 *  layer uses. */
export interface UnifiedTask {
  source: "personal" | "meeting";
  /** Absent for personal tasks. */
  meetingId?: string;
  index: number;
  text: string;
  done: boolean;
  status: TaskStatus;
  priority: number;
  dueAtMs: number | null;
  assignee: string | null;
  tags: string[];
  notes: string;
  /** Normalized YYYY-MM-DD (display); null when absent or unparseable. */
  completedAt: string | null;
  /** Aged-done gate, computed on the RAW item — the null in `completedAt`
   *  can't distinguish "never stamped" (aged) from "unparseable" (visible). */
  archived: boolean;
  meetingTitle?: string;
  meetingStartedAtMs?: number | null;
}

/** Stable-enough React/dnd key: "personal#3" or "meeting#<id>#2". Never
 *  parsed back — drag payloads carry the whole task object. */
export function taskKey(t: UnifiedTask): string {
  return t.source === "personal"
    ? `personal#${t.index}`
    : `meeting#${t.meetingId}#${t.index}`;
}

function dueToMs(due: string | null | undefined): number | null {
  // Same convention the legacy adapters used: Date parses YYYY-MM-DD as UTC
  // midnight; all due comparisons go through startOfDay() so this is stable.
  return due ? new Date(due).getTime() : null;
}

/** Flatten both sources into the one shape every Tasks view consumes. */
export function toUnifiedTasks(
  personal: NoteActionItem[],
  meeting: IndexedActionItem[],
): UnifiedTask[] {
  const out: UnifiedTask[] = personal.map((p, index) => ({
    source: "personal" as const,
    index,
    text: p.text,
    done: !!p.done,
    status: deriveStatus(p),
    priority: p.priority ?? 0,
    dueAtMs: dueToMs(p.due),
    assignee: p.assignee ?? null,
    tags: p.tags ?? [],
    notes: p.notes ?? "",
    completedAt: normalizeCompletedAt(p.completed_at),
    archived: isAgedDone(p),
  }));
  for (const m of meeting) {
    // The aggregate feed includes the personal-tasks sentinel note
    // (id "personal-tasks", title "Tasks") — those rows are already covered
    // by `personal` above; skip them or every personal task shows twice.
    if (m.meeting_id === "personal-tasks") continue;
    out.push({
      source: "meeting",
      meetingId: m.meeting_id,
      index: m.index,
      text: m.text,
      done: !!m.done,
      status: deriveStatus(m),
      priority: m.priority ?? 0,
      dueAtMs: dueToMs(m.due),
      assignee: m.assignee ?? null,
      tags: m.tags ?? [],
      notes: m.notes ?? "",
      completedAt: normalizeCompletedAt(m.completed_at),
      archived: isAgedDone(m),
      meetingTitle: m.meeting_title,
      meetingStartedAtMs: m.meeting_started_at_ms,
    });
  }
  return out;
}

/** Board column order: priority desc → due asc (none last) → meeting date
 *  desc (personal last) → index, for a stable render. v1 has no manual
 *  ordering — this comparator IS the column order. */
export function boardComparator(a: UnifiedTask, b: UnifiedTask): number {
  if (a.priority !== b.priority) return b.priority - a.priority;
  const aDue = a.dueAtMs ?? Number.POSITIVE_INFINITY;
  const bDue = b.dueAtMs ?? Number.POSITIVE_INFINITY;
  if (aDue !== bDue) return aDue - bDue;
  const aMeet = a.meetingStartedAtMs ?? Number.NEGATIVE_INFINITY;
  const bMeet = b.meetingStartedAtMs ?? Number.NEGATIVE_INFINITY;
  if (aMeet !== bMeet) return bMeet - aMeet;
  return a.index - b.index;
}

export type DueBucketKey = "overdue" | "today" | "week" | "later" | "none";

export interface DueBucket {
  key: DueBucketKey;
  items: UnifiedTask[];
}

function startOfDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Group by due date: Overdue / Today / This week / Later / No date. */
export function bucketByDue(tasks: UnifiedTask[]): DueBucket[] {
  const today = startOfDay(Date.now());
  const tomorrow = today + 86_400_000;
  const weekEnd = today + 7 * 86_400_000;

  const buckets: Record<DueBucketKey, UnifiedTask[]> = {
    overdue: [],
    today: [],
    week: [],
    later: [],
    none: [],
  };
  for (const task of tasks) {
    if (task.dueAtMs == null) {
      buckets.none.push(task);
      continue;
    }
    const due = startOfDay(task.dueAtMs);
    if (due < today) buckets.overdue.push(task);
    else if (due < tomorrow) buckets.today.push(task);
    else if (due < weekEnd) buckets.week.push(task);
    else buckets.later.push(task);
  }
  return (["overdue", "today", "week", "later", "none"] as const).map(
    (key) => ({ key, items: buckets[key] }),
  );
}
