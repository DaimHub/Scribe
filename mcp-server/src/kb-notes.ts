import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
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
  listTasks,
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

interface NoteActionItem {
  text: string;
  done?: boolean;
  assignee?: string | null;
  priority?: number;
  due?: string | null;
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
): string {
  const sub = kbFolder && kbFolder.trim() ? kbFolder : "meetings";
  return path.join(repoDir, sub, noteFileName(fm));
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

interface Projection {
  /** Managed front-matter (DB-derived, buildNote key order, no user_edited). */
  fm: NoteFrontMatter;
  /** Body rendered from the summary (used when rebuilding or creating). */
  summaryBody: string;
  repo: "company" | "personal";
  kbFolder: string | null;
}

/** Project a meeting's DB rows into the note's managed front-matter + body.
 *  Returns null for meetings with no shareable notes (raw recordings) — exact
 *  parity with buildNote's skip guard. */
function project(meetingId: string): Projection | null {
  const m = getMeeting(meetingId);
  if (!m) return null;
  const summary = safeJson<MeetingSummaryShape>(m.summary_json);
  const bullets = safeJson<string[]>(m.bullets_json) ?? [];
  const tasks = listTasks(meetingId);
  if (!summary && bullets.length === 0 && tasks.length === 0) return null;

  const speakers = listSpeakers(meetingId);
  const nameBySpeaker = new Map(
    speakers.map((s) => [s.speaker_id, s.display_name]),
  );
  const participants = Array.from(
    new Set(
      speakers.map((s) => s.display_name).filter((n) => !isGenericSpeaker(n)),
    ),
  );
  const tags = listTagsForMeeting(meetingId).map((t) => t.name);
  const ev = getLinkedEvent(meetingId);
  const pipeline = safeJson<{ notes?: string }>(m.pipeline_json);

  const actionItems: NoteActionItem[] = tasks.map((t) => ({
    text: t.text,
    done: t.done === 1,
    assignee: t.assignee_speaker_id
      ? (nameBySpeaker.get(t.assignee_speaker_id) ?? null)
      : null,
    priority: t.priority,
    due: t.due_at_ms ? new Date(t.due_at_ms).toISOString().slice(0, 10) : null,
  }));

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
    action_items: actionItems.length ? actionItems : undefined,
    key_points: bullets.length ? bullets : undefined,
    source: {
      transcript_shared: false,
      generated_by: pipeline?.notes ?? undefined,
      generated_at: summary?.generated_at_ms
        ? new Date(summary.generated_at_ms).toISOString()
        : undefined,
    },
  };
  return {
    fm,
    summaryBody: renderBody(summary),
    repo: visibility,
    kbFolder: m.kb_folder ?? null,
  };
}

// --- Public API -----------------------------------------------------------

/**
 * Materialize a meeting's note file from the current DB state and refresh its
 * kb_notes index row. Call this after a notes-related DB write.
 *
 * - `rebuildBody: true`  (set_summary) — re-render the body from the summary and
 *   clear the user_edited flag (a regenerate, like the app's forced rewrite).
 * - `rebuildBody: false` (bullets / tags / action items / title / visibility /
 *   speakers / calendar) — preserve the existing body verbatim (never clobber a
 *   hand-written note) and only overlay the managed front-matter fields.
 *
 * Handles cross-repo moves (visibility) and renames (title → slug) by deleting
 * the stale file at the note's previous path — the same cleanup the app's
 * materializeMeeting does, minus git. A meeting with no shareable notes is a
 * no-op. Throws on file/IO failure so the tool surfaces it (the DB write has
 * already committed; the app will reconcile the file on next launch).
 */
export function writeMeetingNote(
  meetingId: string,
  opts: { rebuildBody: boolean },
): void {
  const proj = project(meetingId);
  if (!proj) return; // raw recording — nothing shareable to write
  const paths = resolveKbPaths();
  const repoDir = proj.repo === "company" ? paths.company : paths.privateDir;
  // Previous on-disk location from the index, captured BEFORE the upsert
  // repoints it — lets us clean up the stale copy after a move/rename.
  const prev = getNoteForMeeting(meetingId);
  const target = meetingNotePath(repoDir, proj.fm, proj.kbFolder);

  // Read the existing file at its CURRENT location (prev path; target may differ
  // on a rename/move) to preserve a hand-edited body + any unknown front-matter.
  const existingPath =
    prev?.abs_path && existsSync(prev.abs_path)
      ? prev.abs_path
      : existsSync(target)
        ? target
        : null;
  let existing: ParsedNote | null = null;
  if (existingPath) {
    try {
      existing = parseNoteContent(readFileSync(existingPath, "utf8"), existingPath);
    } catch {
      existing = null;
    }
  }

  // Body: rebuild from summary on set_summary or when no file exists yet;
  // otherwise keep the existing body untouched.
  const body = opts.rebuildBody || !existing ? proj.summaryBody : existing.body;

  // Front-matter: overlay managed fields onto any existing ones (preserves
  // unknown keys a user added). user_edited is cleared on a body rebuild,
  // preserved otherwise.
  const fm: NoteFrontMatter = existing
    ? { ...existing.frontMatter, ...proj.fm }
    : { ...proj.fm };
  if (opts.rebuildBody) delete fm.user_edited;
  else if (existing?.frontMatter?.user_edited) fm.user_edited = true;
  else delete fm.user_edited;

  writeNoteFileSync(target, serializeNote(fm, body));

  // Refresh the index row (mirror reindexNoteFile) so reads are immediately
  // fresh — here and in the app once it observes the file change.
  upsertKbNote({
    id: proj.fm.id,
    repo: proj.repo,
    abs_path: target,
    title: fm.title ?? null,
    date_ms: toMs(typeof fm.date === "string" ? fm.date : undefined),
    visibility: (fm.visibility as string) ?? proj.repo,
    tags_json: JSON.stringify(fm.tags ?? []),
    participants_json: JSON.stringify(fm.participants ?? []),
    action_items_json: JSON.stringify(fm.action_items ?? []),
    frontmatter_json: JSON.stringify(fm),
    body,
  });

  // If the note moved (title → slug, or visibility → repo), drop the stale copy
  // at its previous path. Best-effort: a failed unlink must not fail the write.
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
