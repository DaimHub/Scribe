import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import matter from "gray-matter";

/**
 * File-native note layer. A meeting note is a Markdown file with a YAML
 * front-matter header — the source of truth for shareable knowledge (see
 * docs/file-native-kb.md). This module is deliberately Electron-free: it
 * operates on absolute paths only, so the parse/serialize/slug logic is unit
 * testable without the app runtime. Path resolution (which repo, where) lives
 * in kb-git.ts; persistence/indexing in kb-index.ts.
 */

/** Kanban column of a task. Files created before the board feature carry no
 *  `status` key — readers must go through deriveStatus(). */
export type TaskStatus = "todo" | "doing" | "done";

export interface NoteActionItem {
  text: string;
  done?: boolean;
  /** Display name of the assignee, or null/absent if unassigned. */
  assignee?: string | null;
  /** 0 = none, 1 = low, 2 = medium, 3 = high. */
  priority?: number;
  /** ISO date (YYYY-MM-DD) or null/absent. */
  due?: string | null;
  /** Kanban column; absent on legacy items — read via deriveStatus(). */
  status?: TaskStatus;
  /** Free-form labels; absent/empty = none (empty writes drop the key). */
  tags?: string[];
  /** Optional longer description; absent/empty = none. */
  notes?: string;
  /** Local date (YYYY-MM-DD) the item was completed. Owned by
   *  applyDoneTransition — present iff done; never set directly. */
  completed_at?: string | null;
}

/** Partial edit of a task, applied by applyTaskPatch. `completed_at` is
 *  deliberately absent — it is owned by applyDoneTransition. */
export interface TaskPatch {
  text?: string;
  done?: boolean;
  status?: TaskStatus;
  /** 0 = none, 1 = low, 2 = medium, 3 = high. */
  priority?: number;
  /** undefined = untouched, null = clear. */
  dueAtMs?: number | null;
  assignee?: string | null;
  /** [] clears (key dropped from the file). */
  tags?: string[];
  /** ""/whitespace clears (key dropped from the file). */
  notes?: string;
}

/** Local calendar date (YYYY-MM-DD) — "the day I finished it" follows the
 *  user's wall clock, not UTC.
 *  Mirrored in mcp-server/src/kb-notes.ts and lib/tasks.ts — keep in sync. */
export function todayISO(): string {
  const d = new Date();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

/** Effective status of an item; legacy items carry only `done`. The vault is
 *  hand-editable, so runtime values may be anything ("Done", "in progress",
 *  a YAML boolean…) — anything outside the literal set falls back to the
 *  done flag instead of leaking junk to readers.
 *  Mirrored in mcp-server/src/kb-notes.ts and lib/tasks.ts — keep in sync. */
export function deriveStatus(item: NoteActionItem): TaskStatus {
  const s = item.status;
  if (s === "todo" || s === "doing" || s === "done") return s;
  return item.done ? "done" : "todo";
}

/** Normalize a completed_at value read from YAML to YYYY-MM-DD, or null when
 *  absent/unparseable. Writers emit quoted strings, but a hand-written
 *  unquoted date parses as a JS Date, and the index's JSON round-trip turns
 *  that into a full ISO string — accept all three.
 *  Mirrored in lib/tasks.ts — keep in sync. */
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

/** Apply a done/status change while keeping the coupled fields consistent:
 *  `done === (status === "done")` and `completed_at` present iff done —
 *  stamped once, never re-stamped (idempotent re-sets must not churn file
 *  bytes). When both `done` and `status` are given, status wins.
 *  Mirrored in mcp-server/src/kb-notes.ts and (for optimistic UI patches)
 *  lib/tasks.ts — keep in sync. */
export function applyDoneTransition(
  item: NoteActionItem,
  next: { done?: boolean; status?: TaskStatus },
): void {
  const target =
    next.status ??
    (next.done === undefined ? undefined : next.done ? "done" : "todo");
  if (target === undefined) return;
  if (target === "done") {
    item.done = true;
    item.status = "done";
    if (!item.completed_at) item.completed_at = todayISO();
  } else {
    item.done = false;
    item.status = target;
    item.completed_at = undefined;
  }
}

/** Apply a TaskPatch with a FIXED assignment order (text → priority → due →
 *  assignee → tags → notes → done/status): both writers must assign
 *  identically so identical operations yield identical YAML key order.
 *  Mirrored in mcp-server/src/kb-notes.ts — keep both in sync. */
export function applyTaskPatch(item: NoteActionItem, patch: TaskPatch): void {
  if (patch.text !== undefined) item.text = patch.text;
  if (patch.priority !== undefined) item.priority = patch.priority;
  if (patch.dueAtMs !== undefined)
    item.due = patch.dueAtMs
      ? new Date(patch.dueAtMs).toISOString().slice(0, 10)
      : null;
  if (patch.assignee !== undefined) item.assignee = patch.assignee;
  if (patch.tags !== undefined)
    item.tags = patch.tags.length ? patch.tags : undefined;
  if (patch.notes !== undefined)
    item.notes = patch.notes.trim() ? patch.notes : undefined;
  applyDoneTransition(item, { done: patch.done, status: patch.status });
}

/** Done tasks older than this many days are "archived": hidden in the Tasks
 *  UI behind a toggle. Meeting items never leave their note; only personal
 *  tasks can be physically archived (manual action). */
export const DONE_AGE_DAYS = 14;

/** Whether a done item has aged out of the visible lists. Legacy done items
 *  without a `completed_at` stamp count as aged immediately; a stamp that is
 *  present but unparseable keeps the item VISIBLE (never hide or physically
 *  archive on a value we can't date).
 *  Mirrored in lib/tasks.ts — keep in sync. */
export function isAgedDone(
  item: NoteActionItem,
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

export interface NoteCalendarEvent {
  id?: string;
  title?: string;
  start?: string;
  end?: string;
}

export interface NoteSource {
  /** Whether the transcript is shared in this file (false by default). */
  transcript_shared?: boolean;
  generated_by?: string;
  generated_at?: string;
}

export interface NoteFrontMatter {
  /** Stable Scribe meeting id (uuid). The canonical key, independent of path. */
  id: string;
  title: string;
  /** ISO timestamp of the meeting start. */
  date?: string;
  duration_ms?: number;
  visibility?: "company" | "personal";
  participants?: string[];
  tags?: string[];
  calendar_event?: NoteCalendarEvent | null;
  action_items?: NoteActionItem[];
  /** Condensed "key points" bullets — the Points clés tab. */
  key_points?: string[];
  /** Free-form personal scratch pad (markdown). User-owned, file-native. */
  scratchpad?: string;
  /** True once the user has edited the note body in-app. Freezes it from being
   *  re-derived from the DB (materializeMeeting skips it unless forced, e.g. on
   *  regeneration). */
  user_edited?: boolean;
  source?: NoteSource;
  /** Unknown keys are preserved across a read-modify-write round-trip. */
  [k: string]: unknown;
}

export interface ParsedNote {
  frontMatter: NoteFrontMatter;
  /** Markdown body (everything after the front-matter). */
  body: string;
  absPath: string;
}

/** URL/file-safe slug from a title: lowercased, de-accented, dash-joined. */
export function slugify(title: string): string {
  const s = (title ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return s || "note";
}

/** Filename for a note: `YYYY-MM-DD-<slug>-<id8>.md`. The id8 suffix keeps it
 *  unique even if two meetings share a date + title. */
export function noteFileName(fm: NoteFrontMatter): string {
  const d = fm.date ? new Date(fm.date) : null;
  const datePart =
    d && !Number.isNaN(d.getTime())
      ? d.toISOString().slice(0, 10)
      : "0000-00-00";
  const id8 = (fm.id ?? "").replace(/-/g, "").slice(0, 8) || "00000000";
  return `${datePart}-${slugify(fm.title)}-${id8}.md`;
}

/** Absolute path of a meeting's note within its repo. Filed under `kbFolder`
 *  (a path relative to the repo root) when set, else `looseSub` for "loose"
 *  meetings — `"meetings"` by default; `""` files them at the repo root. */
export function meetingNotePath(
  repoDir: string,
  fm: NoteFrontMatter,
  kbFolder?: string | null,
  looseSub: string = "meetings",
): string {
  const sub = kbFolder && kbFolder.trim() ? kbFolder : looseSub;
  return sub
    ? path.join(repoDir, sub, noteFileName(fm))
    : path.join(repoDir, noteFileName(fm));
}

/** Deep-drop keys whose value is `undefined`. js-yaml (via gray-matter) THROWS
 *  on undefined values rather than omitting them, so a meeting missing optional
 *  fields (no calendar event / tags / participants) can't be serialized
 *  otherwise. null is kept (valid YAML, e.g. action-item `due: null`).
 *  Mirrored in mcp-server/src/kb-notes.ts — keep both in sync. */
function stripUndefined<T>(v: T): T {
  if (Array.isArray(v)) return v.map((x) => stripUndefined(x)) as unknown as T;
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      if (val !== undefined) out[k] = stripUndefined(val);
    }
    return out as T;
  }
  return v;
}

/** Serialize front-matter + body into a Markdown file string. */
export function serializeNote(fm: NoteFrontMatter, body: string): string {
  return matter.stringify(
    `\n${body.trim()}\n`,
    stripUndefined(fm) as Record<string, unknown>,
  );
}

export function parseNoteContent(raw: string, absPath: string): ParsedNote {
  const parsed = matter(raw);
  return {
    frontMatter: parsed.data as NoteFrontMatter,
    body: parsed.content.trim(),
    absPath,
  };
}

export async function readNoteFile(absPath: string): Promise<ParsedNote> {
  return parseNoteContent(await readFile(absPath, "utf8"), absPath);
}

/** Write a note file, but only if the content actually changed. Returns true
 *  when written, false when skipped (identical) — lets callers avoid needless
 *  git churn / reindex / commits when re-materializing unchanged meetings. */
export async function writeNoteFile(
  absPath: string,
  fm: NoteFrontMatter,
  body: string,
): Promise<boolean> {
  const content = serializeNote(fm, body);
  if (existsSync(absPath)) {
    try {
      if ((await readFile(absPath, "utf8")) === content) return false;
    } catch {
      /* unreadable — fall through and overwrite */
    }
  }
  await mkdir(path.dirname(absPath), { recursive: true });
  await writeFile(absPath, content, "utf8");
  return true;
}

/** Scan a repo's `meetings/` dir for note files. Returns [] if the dir is
 *  absent (KB not cloned yet). Malformed/unreadable files are skipped, never
 *  thrown — one bad file must not break the whole index. */
/** Dirs never scanned for notes (mirrors the KB tree's skip set). */
const NOTE_SCAN_SKIP = new Set([".git", ".obsidian", ".trash", "node_modules"]);

/** Recursively collect every note-with-`id` (i.e. meeting notes) in a repo —
 *  loose ones under `meetings/` and folder-filed ones anywhere else. Reference
 *  docs (no `id` front-matter) are ignored. `excludeDirs` skips nested repos
 *  (e.g. the personal `perso/` dir when scanning the company root). */
export async function scanMeetingNotes(
  repoDir: string,
  excludeDirs: string[] = [],
): Promise<ParsedNote[]> {
  const excluded = new Set(excludeDirs.map((d) => path.resolve(d)));
  const out: ParsedNote[] = [];
  async function walk(dir: string, depth: number): Promise<void> {
    if (depth > 12 || excluded.has(path.resolve(dir))) return;
    const ents = await readdir(dir, { withFileTypes: true }).catch(() => null);
    if (!ents) return;
    for (const ent of ents) {
      const name = ent.name;
      if (name.startsWith(".") || NOTE_SCAN_SKIP.has(name)) continue;
      const abs = path.join(dir, name);
      if (ent.isDirectory()) {
        await walk(abs, depth + 1);
      } else if (ent.isFile() && name.endsWith(".md")) {
        try {
          const note = await readNoteFile(abs);
          if (note.frontMatter?.id) out.push(note);
        } catch {
          /* skip unreadable / malformed front-matter */
        }
      }
    }
  }
  await walk(repoDir, 0);
  return out;
}
