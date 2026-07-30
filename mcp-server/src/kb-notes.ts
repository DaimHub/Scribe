import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  unlinkSync,
  writeFileSync,
  type Dirent,
} from "node:fs";
import path from "node:path";
import matter from "gray-matter";
import {
  deleteKbNote,
  getKbCompanyPathSetting,
  getLinkedEvent,
  getMeeting,
  getNoteForMeeting,
  listSpeakers,
  listTagsForMeeting,
  resolveUserDataDir,
  upsertKbNote,
} from "./db.js";

/**
 * File-native note layer for the MCP server.
 *
 * The Markdown note files in the KB (company/ + private|perso/) are the source
 * of truth; SQLite is a rebuildable index over them. This module lets the MCP
 * write those files DIRECTLY after a notes-related DB write, so an edit made
 * through Claude lands in the file (and the kb_notes index) even when the
 * Scribe app is closed — instead of being stranded in the legacy SQLite columns
 * until the app next reconciles.
 *
 * It is a deliberate, SYNCHRONOUS, Electron-free mirror of the app's
 * electron/services/{kb-store,kb-materialize,kb-index,kb-git}.ts — the same
 * pattern db.ts already uses (mirroring electron/services/db.ts) because those
 * modules pull in Electron's `app`. The projection is kept BYTE-IDENTICAL to the
 * app's materializeMeeting() (same gray-matter, same renderBody, same
 * front-matter key order) so that, if the app is also running, its
 * resyncAllMeetings() sees identical content and skips — no churn, no conflict.
 *
 * NO GIT: like the app under its GIT_WRITE_DISABLED safety lock, this never runs
 * git. The user's own git tooling versions the files.
 */

// --- Note shape (mirror of kb-store.ts NoteFrontMatter) -------------------

/** Kanban column of a task. Files created before the board feature carry no
 *  `status` key — readers must go through deriveStatus().
 *  Mirror of kb-store.ts TaskStatus. */
export type TaskStatus = "todo" | "doing" | "done";

export interface NoteActionItem {
  text: string;
  done?: boolean;
  assignee?: string | null;
  priority?: number;
  due?: string | null;
  status?: TaskStatus;
  tags?: string[];
  notes?: string;
  completed_at?: string | null;
}

/** Partial edit of a task, applied by applyTaskPatch. `completed_at` is
 *  deliberately absent — it is owned by applyDoneTransition.
 *  Mirror of kb-store.ts TaskPatch. */
export interface TaskPatch {
  text?: string;
  done?: boolean;
  status?: TaskStatus;
  priority?: number;
  dueAtMs?: number | null;
  assignee?: string | null;
  tags?: string[];
  notes?: string;
}

/** Local calendar date (YYYY-MM-DD) — "the day I finished it" follows the
 *  user's wall clock, not UTC.
 *  Mirror of electron/services/kb-store.ts todayISO — keep in sync. */
export function todayISO(): string {
  const d = new Date();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

/** Effective status of an item; legacy items carry only `done`. Hand-edited
 *  YAML may hold anything — non-literal values fall back to the done flag.
 *  Mirror of electron/services/kb-store.ts deriveStatus — keep in sync. */
export function deriveStatus(item: {
  status?: TaskStatus | null;
  done?: boolean;
}): TaskStatus {
  const s = item.status;
  if (s === "todo" || s === "doing" || s === "done") return s;
  return item.done ? "done" : "todo";
}

/** Apply a done/status change while keeping the coupled fields consistent:
 *  `done === (status === "done")` and `completed_at` present iff done —
 *  stamped once, never re-stamped (idempotent re-sets must not churn file
 *  bytes). When both `done` and `status` are given, status wins.
 *  Mirror of electron/services/kb-store.ts applyDoneTransition — keep in
 *  sync. */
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
 *  Mirror of electron/services/kb-store.ts applyTaskPatch — keep in sync. */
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

interface NoteCalendarEvent {
  id?: string;
  title?: string;
  start?: string;
  end?: string;
}

interface NoteFrontMatter {
  id: string;
  title: string;
  date?: string;
  duration_ms?: number;
  visibility?: "company" | "personal";
  participants?: string[];
  tags?: string[];
  calendar_event?: NoteCalendarEvent | null;
  action_items?: NoteActionItem[];
  key_points?: string[];
  scratchpad?: string;
  user_edited?: boolean;
  source?: {
    transcript_shared?: boolean;
    generated_by?: string;
    generated_at?: string;
  };
  [k: string]: unknown;
}

interface ParsedNote {
  frontMatter: NoteFrontMatter;
  body: string;
  absPath: string;
}

interface MeetingSummaryShape {
  executive_summary?: Array<{ topic: string; detail: string }>;
  full_summary?: string;
  sections?: Array<{ title: string; content: string }>;
  decisions?: string[];
  generated_at_ms?: number;
}

// --- Pure helpers (mirror kb-store.ts) ------------------------------------

/** URL/file-safe slug from a title: lowercased, de-accented, dash-joined. */
function slugify(title: string): string {
  const s = (title ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return s || "note";
}

/** Filename for a note: `YYYY-MM-DD-<slug>-<id8>.md`. */
function noteFileName(fm: NoteFrontMatter): string {
  const d = fm.date ? new Date(fm.date) : null;
  const datePart =
    d && !Number.isNaN(d.getTime())
      ? d.toISOString().slice(0, 10)
      : "0000-00-00";
  const id8 = (fm.id ?? "").replace(/-/g, "").slice(0, 8) || "00000000";
  return `${datePart}-${slugify(fm.title)}-${id8}.md`;
}

/** Absolute path of a meeting's note within its repo. */
function meetingNotePath(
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
 *  otherwise. Stripping leaves a fully-populated note byte-identical to the
 *  app's output (nothing to drop) while making a sparse one serializable. null
 *  is kept (valid YAML, e.g. action-item `due: null`). */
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

/** Serialize front-matter + body into a Markdown file string. Mirror of
 *  kb-store.ts serializeNote (same gray-matter) so output round-trips
 *  byte-for-byte with the app, minus the undefined values js-yaml can't dump. */
function serializeNote(fm: NoteFrontMatter, body: string): string {
  return matter.stringify(
    `\n${body.trim()}\n`,
    stripUndefined(fm) as Record<string, unknown>,
  );
}

function parseNoteContent(raw: string, absPath: string): ParsedNote {
  const parsed = matter(raw);
  return {
    frontMatter: parsed.data as NoteFrontMatter,
    body: parsed.content.trim(),
    absPath,
  };
}

/** Write a note file, but only if the content actually changed. */
function writeNoteFileSync(absPath: string, content: string): boolean {
  if (existsSync(absPath)) {
    try {
      if (readFileSync(absPath, "utf8") === content) return false;
    } catch {
      /* unreadable — fall through and overwrite */
    }
  }
  mkdirSync(path.dirname(absPath), { recursive: true });
  writeFileSync(absPath, content, "utf8");
  return true;
}

function safeJson<T>(s: string | null): T | null {
  if (!s) return null;
  try {
    return JSON.parse(s) as T;
  } catch {
    return null;
  }
}

function toMs(date?: string): number | null {
  if (!date) return null;
  const t = new Date(date).getTime();
  return Number.isNaN(t) ? null : t;
}

// --- KB path resolution (mirror kb-git.ts resolveCompanyKbPaths) ----------

interface KbPaths {
  company: string;
  privateDir: string;
}

/** Mirror of resolveCompanyKbPaths(): the app-managed root is
 *  `<userData>/kb`; the company section is the user-managed folder when set,
 *  else `<root>/company`; the personal section is `<companyPath>/perso` when a
 *  company folder is configured, else `<root>/private`. */
function resolveKbPaths(): KbPaths {
  const root = path.join(resolveUserDataDir(), "kb");
  const companyPath = getKbCompanyPathSetting();
  return {
    company: companyPath || path.join(root, "company"),
    privateDir: companyPath ? path.join(companyPath, "perso") : path.join(root, "private"),
  };
}

// --- KB folder management (mirror kb-files.ts + kb-index.ts walk) ----------

/** Dirs never offered as meeting destinations. Mirrors kb-index.ts KB_TREE_SKIP
 *  (+ `.scribe`, the vault dir). `meetings/` is excluded because that's the
 *  "loose" location a null kb_folder already maps to. */
const KB_FOLDER_SKIP = new Set([
  ".git",
  ".obsidian",
  ".trash",
  "node_modules",
  "meetings",
  ".scribe",
]);

function repoDirForSection(section: "company" | "personal"): string {
  const paths = resolveKbPaths();
  return section === "company" ? paths.company : paths.privateDir;
}

/** Resolve `rel` inside a section's repo, returning the absolute path only if it
 *  stays within the repo root (rejects `..` traversal). */
function resolveInsideRepo(
  section: "company" | "personal",
  rel: string,
): string | null {
  const root = path.resolve(repoDirForSection(section));
  const abs = path.resolve(path.join(root, rel));
  return abs === root || abs.startsWith(root + path.sep) ? abs : null;
}

function walkFolderRels(
  absDir: string,
  relPrefix: string,
  out: string[],
  depth: number,
): void {
  if (depth > 12) return;
  let ents: Dirent[];
  try {
    ents = readdirSync(absDir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const ent of ents) {
    if (!ent.isDirectory()) continue;
    const name = ent.name;
    if (name.startsWith(".") || KB_FOLDER_SKIP.has(name)) continue;
    const rel = relPrefix ? `${relPrefix}/${name}` : name;
    out.push(rel);
    walkFolderRels(path.join(absDir, name), rel, out, depth + 1);
  }
}

/** Every KB folder a meeting can be filed into, per section. Paths are relative
 *  to the section root and use "/" — exactly the `kb_folder` strings move_meeting
 *  expects. Mirrors the app's listKbTree dir walk (same skip set; perso/ is its
 *  own section, not nested under company). */
export function listKbFolders(): {
  section: "company" | "personal";
  path: string;
}[] {
  const paths = resolveKbPaths();
  const out: { section: "company" | "personal"; path: string }[] = [];
  const comp: string[] = [];
  walkFolderRels(paths.company, "", comp, 0);
  for (const p of comp) {
    if (p === "perso" || p.startsWith("perso/")) continue; // its own section
    out.push({ section: "company", path: p });
  }
  if (existsSync(paths.privateDir)) {
    const pers: string[] = [];
    walkFolderRels(paths.privateDir, "", pers, 0);
    for (const p of pers) out.push({ section: "personal", path: p });
  }
  return out;
}

/** True when `rel` is an existing directory inside the section. */
export function kbFolderExists(
  section: "company" | "personal",
  rel: string,
): boolean {
  const abs = resolveInsideRepo(section, rel);
  if (!abs) return false;
  try {
    return existsSync(abs) && statSync(abs).isDirectory();
  } catch {
    return false;
  }
}

/** Create a KB folder (mkdir -p) under `parent` (path relative to the section
 *  root, null = section root). Returns its path relative to the section root. */
export function createKbFolder(
  section: "company" | "personal",
  parent: string | null,
  name: string,
): { section: "company" | "personal"; path: string } {
  const clean = name.trim();
  if (
    !clean ||
    clean.includes("/") ||
    clean.includes("\\") ||
    clean.startsWith(".")
  ) {
    throw new Error(`invalid folder name: ${name}`);
  }
  const rel = parent && parent.trim() ? `${parent.trim()}/${clean}` : clean;
  const abs = resolveInsideRepo(section, rel);
  if (!abs) throw new Error("folder path escapes the KB");
  mkdirSync(abs, { recursive: true });
  return { section, path: rel };
}

// --- Projection (mirror kb-materialize.ts buildNote/renderBody) -----------

function isGenericSpeaker(name: string): boolean {
  return !name || /^speaker[\s_]?\d*$/i.test(name.trim());
}

function renderBody(summary: MeetingSummaryShape | null): string {
  const parts: string[] = [];
  if (summary?.executive_summary?.length) {
    parts.push("## Résumé exécutif");
    for (const b of summary.executive_summary) {
      parts.push(`- **${b.topic}** — ${b.detail}`);
    }
    parts.push("");
  }
  if (summary?.full_summary) parts.push("## Résumé", summary.full_summary, "");
  if (summary?.sections?.length) {
    for (const s of summary.sections) parts.push(`### ${s.title}`, s.content, "");
  }
  if (summary?.decisions?.length) {
    parts.push("## Décisions");
    for (const d of summary.decisions) parts.push(`- ${d}`);
    parts.push("");
  }
  // Key points live in front-matter (key_points) — not duplicated in the body.
  return parts.join("\n").trim();
}

interface Managed {
  fm: NoteFrontMatter;
  repo: "company" | "personal";
  kbFolder: string | null;
  generatedBy: string | undefined;
}

/** DB-managed front-matter for a meeting (title/visibility/participants/tags/
 *  calendar/date/duration) — fields the DB owns. EXCLUDES file-owned content
 *  (body/key_points/action_items/scratchpad). Null if the meeting is gone. */
function managedFrontmatter(meetingId: string): Managed | null {
  const m = getMeeting(meetingId);
  if (!m) return null;
  const speakers = listSpeakers(meetingId);
  const participants = Array.from(
    new Set(
      speakers.map((s) => s.display_name).filter((n) => !isGenericSpeaker(n)),
    ),
  );
  const tags = listTagsForMeeting(meetingId).map((t) => t.name);
  const ev = getLinkedEvent(meetingId);
  const pipeline = safeJson<{ notes?: string }>(m.pipeline_json);
  const visibility: "company" | "personal" =
    m.visibility === "company" ? "company" : "personal";
  const fm: NoteFrontMatter = {
    id: m.id,
    title: m.title,
    date: m.started_at_ms ? new Date(m.started_at_ms).toISOString() : undefined,
    duration_ms: m.duration_ms ?? undefined,
    visibility,
    participants: participants.length ? participants : undefined,
    tags: tags.length ? tags : undefined,
    calendar_event: ev
      ? {
          id: ev.id,
          title: ev.title,
          start: new Date(ev.start_at_ms).toISOString(),
          end: new Date(ev.end_at_ms).toISOString(),
        }
      : undefined,
  };
  // NOTE: `source` is deliberately NOT part of the managed overlay — it's
  // file-owned content. A metadata refresh (writeNote({})) must PRESERVE the
  // file's existing source (incl. generated_at), exactly like the app's
  // relocateExistingNote. Only setNoteSummary rewrites source, using
  // generatedBy below (mirrors the app's writeGeneratedNote).
  return {
    fm,
    repo: visibility,
    kbFolder: m.kb_folder ?? null,
    generatedBy: pipeline?.notes ?? undefined,
  };
}

// --- Public API -----------------------------------------------------------

/** Read a meeting's note straight from its `.md` file (the source of truth). */
function readNote(meetingId: string): ParsedNote | null {
  const prev = getNoteForMeeting(meetingId);
  if (!prev?.abs_path || !existsSync(prev.abs_path)) return null;
  try {
    return parseNoteContent(readFileSync(prev.abs_path, "utf8"), prev.abs_path);
  } catch {
    return null;
  }
}

/** Core file write: refresh DB-MANAGED front-matter onto the existing file (or
 *  init a minimal one), apply a body / front-matter change, write + reindex +
 *  clean up a moved/renamed copy. Content (body/key_points/action_items/
 *  scratchpad) is NEVER taken from the DB — only what the caller passes, so an
 *  MCP edit can't clobber file content the app generated. */
function writeNote(
  meetingId: string,
  opts: {
    body?: string;
    mutateFm?: (fm: NoteFrontMatter, managed: Managed) => void;
    clearUserEdited?: boolean;
  },
): void {
  const managed = managedFrontmatter(meetingId);
  if (!managed) return;
  const paths = resolveKbPaths();
  const repoDir =
    managed.repo === "company" ? paths.company : paths.privateDir;
  const prev = getNoteForMeeting(meetingId);
  const existing = readNote(meetingId);

  const fm: NoteFrontMatter = { ...(existing?.frontMatter ?? {}), ...managed.fm };
  let body = existing?.body ?? "";
  if (opts.body !== undefined) body = opts.body;
  if (opts.mutateFm) opts.mutateFm(fm, managed);
  if (opts.clearUserEdited) delete fm.user_edited;
  else if (existing?.frontMatter?.user_edited) fm.user_edited = true;
  else delete fm.user_edited;

  const target = meetingNotePath(
    repoDir,
    fm,
    managed.kbFolder,
    managed.repo === "personal" ? "" : "meetings",
  );
  writeNoteFileSync(target, serializeNote(fm, body));
  upsertKbNote({
    id: fm.id,
    repo: managed.repo,
    abs_path: target,
    title: fm.title ?? null,
    date_ms: toMs(typeof fm.date === "string" ? fm.date : undefined),
    visibility: (fm.visibility as string) ?? managed.repo,
    tags_json: JSON.stringify(fm.tags ?? []),
    participants_json: JSON.stringify(fm.participants ?? []),
    action_items_json: JSON.stringify(fm.action_items ?? []),
    frontmatter_json: JSON.stringify(fm),
    body,
  });
  if (
    prev?.abs_path &&
    path.resolve(prev.abs_path) !== path.resolve(target) &&
    existsSync(prev.abs_path)
  ) {
    try {
      unlinkSync(prev.abs_path);
    } catch {
      /* best effort */
    }
  }
}

/** Refresh only the DB-managed front-matter (title/visibility/tags/participants/
 *  calendar) onto the file, preserving body + content. Use after a rename /
 *  visibility / tag / speaker / calendar change. */
export function refreshNoteFrontmatter(meetingId: string): void {
  writeNote(meetingId, {});
}

/** Back-compat alias: callers that refreshed the note after a metadata edit.
 *  File-native — never re-derives content from the DB (rebuildBody ignored). */
export function writeMeetingNote(
  meetingId: string,
  _opts?: { rebuildBody: boolean },
): void {
  writeNote(meetingId, {});
}

/** Replace the note body from a structured summary (set_summary); clears the
 *  user_edited freeze like the app's forced regenerate. */
export function setNoteSummary(
  meetingId: string,
  summary: MeetingSummaryShape,
): void {
  writeNote(meetingId, {
    body: renderBody(summary),
    clearUserEdited: true,
    mutateFm: (fm, managed) => {
      fm.source = {
        transcript_shared: false,
        generated_by: managed.generatedBy,
        generated_at: summary.generated_at_ms
          ? new Date(summary.generated_at_ms).toISOString()
          : undefined,
      };
    },
  });
}

/** Set the note's key points (set_bullets). */
export function setNoteKeyPoints(meetingId: string, bullets: string[]): void {
  writeNote(meetingId, {
    mutateFm: (fm) => {
      fm.key_points = bullets.length ? bullets : undefined;
    },
  });
}

/** Set the note's scratchpad (set_scratchpad). */
export function setNoteScratchpad(meetingId: string, text: string): void {
  writeNote(meetingId, {
    mutateFm: (fm) => {
      fm.scratchpad = text.trim() ? text : undefined;
    },
  });
}

/** Mutate the note's action items (add / done / delete by index). */
export function updateNoteActionItems(
  meetingId: string,
  mutate: (items: NoteActionItem[]) => NoteActionItem[],
): void {
  writeNote(meetingId, {
    mutateFm: (fm) => {
      const cur = Array.isArray(fm.action_items) ? fm.action_items : [];
      const next = mutate(cur.map((i) => ({ ...i })));
      fm.action_items = next.length ? next : undefined;
    },
  });
}

/** Read a note's content from its file, or null if there's no note file. */
export function getNoteContent(meetingId: string): {
  body: string;
  key_points: string[];
  action_items: NoteActionItem[];
  scratchpad: string;
} | null {
  const note = readNote(meetingId);
  if (!note) return null;
  const fm = note.frontMatter;
  return {
    body: note.body,
    key_points: Array.isArray(fm.key_points)
      ? (fm.key_points.filter((x) => typeof x === "string") as string[])
      : [],
    action_items: Array.isArray(fm.action_items)
      ? (fm.action_items as NoteActionItem[])
      : [],
    scratchpad: typeof fm.scratchpad === "string" ? fm.scratchpad : "",
  };
}

/** Sentinel id for the loose personal-tasks note (`<perso>/Tasks.md`). */
export const PERSONAL_TASKS_ID = "personal-tasks";

function personalTasksPath(): string {
  return path.join(resolveKbPaths().privateDir, "Tasks.md");
}

/** Read the personal-tasks list from the sentinel note. */
export function getPersonalTasks(): NoteActionItem[] {
  const abs = personalTasksPath();
  if (!existsSync(abs)) return [];
  try {
    const parsed = parseNoteContent(readFileSync(abs, "utf8"), abs);
    return Array.isArray(parsed.frontMatter.action_items)
      ? (parsed.frontMatter.action_items as NoteActionItem[])
      : [];
  } catch {
    return [];
  }
}

/** Mutate the personal-tasks list (loose todos), stored in `<perso>/Tasks.md`. */
export function updatePersonalTasks(
  mutate: (items: NoteActionItem[]) => NoteActionItem[],
): void {
  const abs = personalTasksPath();
  let fm: NoteFrontMatter = {
    id: PERSONAL_TASKS_ID,
    title: "Tasks",
    visibility: "personal",
  };
  let items: NoteActionItem[] = [];
  if (existsSync(abs)) {
    try {
      const parsed = parseNoteContent(readFileSync(abs, "utf8"), abs);
      fm = parsed.frontMatter;
      if (Array.isArray(fm.action_items)) items = fm.action_items;
    } catch {
      /* re-init */
    }
  }
  const next = mutate(items.map((i) => ({ ...i })));
  const out: NoteFrontMatter = {
    ...fm,
    id: PERSONAL_TASKS_ID,
    title: typeof fm.title === "string" ? fm.title : "Tasks",
    visibility: "personal",
    action_items: next.length ? next : undefined,
  };
  writeNoteFileSync(abs, serializeNote(out, ""));
  upsertKbNote({
    id: PERSONAL_TASKS_ID,
    repo: "personal",
    abs_path: abs,
    title: "Tasks",
    date_ms: null,
    visibility: "personal",
    tags_json: "[]",
    participants_json: "[]",
    action_items_json: JSON.stringify(out.action_items ?? []),
    frontmatter_json: JSON.stringify(out),
    body: "",
  });
}

/** Delete a meeting's note file (from the index location) and its index row.
 *  Best-effort on the file; always clears the index. */
export function deleteMeetingNote(meetingId: string): void {
  const prev = getNoteForMeeting(meetingId);
  if (prev?.abs_path && existsSync(prev.abs_path)) {
    try {
      unlinkSync(prev.abs_path);
    } catch {
      /* best effort */
    }
  }
  deleteKbNote(meetingId);
}
