import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { DatabaseSync, type StatementSync } from "node:sqlite";

// --- Schema-mirrored types ------------------------------------------------
//
// These mirror electron/services/db.ts deliberately rather than importing
// from it — that file pulls in Electron's `app` module, which fails outside
// the Electron runtime. Schema is the contract; if it shifts, queries here
// need updating manually.

export type MeetingStatus =
  | "recording"
  | "recorded"
  | "transcribing"
  | "transcribed"
  | "diarized"
  | "done"
  | "error";

export interface MeetingRow {
  id: string;
  title: string;
  started_at_ms: number;
  ended_at_ms: number | null;
  mic_wav_path: string | null;
  sys_wav_path: string | null;
  status: MeetingStatus;
  duration_ms: number | null;
  summary_json: string | null;
  folder_id: string | null;
  position: number;
  pinned: 0 | 1;
  pipeline_json: string | null;
  notes_template_id: string | null;
  bullets_json: string | null;
  scratchpad: string | null;
  /** "company" → shared KB repo; "personal" → local-only. Drives which repo the
   *  file-native note lives in. Column added by the app's migration. */
  visibility: "company" | "personal";
  /** Relative folder within the repo the note is filed under (null = the
   *  default `meetings/` dir for "loose" notes). */
  kb_folder: string | null;
}

/**
 * Subset of electron/services/db.ts `Pipeline` the MCP server reads/writes.
 * Stage values are human-readable engine labels rendered as badges in the
 * meeting header. The index signature preserves the richer fields the app
 * writes (notes_usage, etc.) across a read-modify-write without modelling
 * them here.
 */
export interface Pipeline {
  transcribe?: string;
  align?: string;
  diarize?: string;
  notes?: string;
  notes_template_id?: string;
  notes_template_name?: string;
  [k: string]: unknown;
}

export interface TranscriptRow {
  meeting_id: string;
  segment_idx: number;
  start_ms: number;
  end_ms: number;
  speaker_id: string | null;
  text: string;
}

export interface SpeakerRow {
  meeting_id: string;
  speaker_id: string;
  display_name: string;
  sample_clip_path: string | null;
  voice_library_id: string | null;
  match_confidence: number | null;
  needs_review: 0 | 1;
}

export interface TaskRow {
  id: number;
  meeting_id: string;
  assignee_speaker_id: string | null;
  text: string;
  done: 0 | 1;
  /** 0 = none, 1 = low, 2 = medium, 3 = high. */
  priority: number;
  due_at_ms: number | null;
  created_at_ms: number;
}

export interface TagRow {
  id: string;
  name: string;
  color: string | null;
  auto: 0 | 1;
  created_at_ms: number;
}

export interface VoiceLibraryRow {
  id: string;
  display_name: string;
  email: string | null;
  /** 1 for the single person representing the app user ("you"), else 0. */
  is_me: 0 | 1;
  dim: number;
  sample_clip_path: string | null;
  n_meetings: number;
  created_at_ms: number;
  updated_at_ms: number;
}

export interface CalendarEventRow {
  id: string;
  account_id: string;
  source_event_id: string;
  title: string;
  description: string | null;
  location: string | null;
  start_at_ms: number;
  end_at_ms: number;
  hangout_link: string | null;
  attendees_json: string | null;
  meeting_id: string | null;
  updated_at_ms: number;
}

// --- Path resolution ------------------------------------------------------

/**
 * Mirror Electron's `app.getPath("userData")` per platform. The MCP server
 * runs outside Electron (Claude Desktop spawns it), so we recompute the
 * path here. `SCRIBE_DB_PATH` env override is for testing.
 */
export function resolveDbPath(): string {
  const override = process.env.SCRIBE_DB_PATH;
  if (override) return override;
  // Vault: when a KB folder is configured, the DB lives in <kb>/.scribe/ so all
  // app instances share it. Falls back to the per-instance userData location.
  const kb = getKbCompanyPathSetting();
  if (kb) return path.join(kb, ".scribe", "scribe.db");
  return path.join(resolveUserDataDir(), "data", "scribe.db");
}

/**
 * Resolve the Scribe userData directory itself (not the db file). Used to
 * locate settings.json (write gate) and logs/mcp.log (audit trail). When
 * SCRIBE_DB_PATH is overridden, walk up from the db file rather than
 * recomputing — keeps dev (Electron userData) and prod consistent.
 */
export function resolveUserDataDir(): string {
  const override = process.env.SCRIBE_DB_PATH;
  if (override) {
    // .../<userData>/data/scribe.db → .../<userData>
    return path.dirname(path.dirname(override));
  }
  const home = homedir();
  if (process.platform === "darwin") {
    return path.join(home, "Library", "Application Support", "Scribe");
  }
  if (process.platform === "win32") {
    const appData = process.env.APPDATA ?? path.join(home, "AppData", "Roaming");
    return path.join(appData, "Scribe");
  }
  const xdg = process.env.XDG_CONFIG_HOME ?? path.join(home, ".config");
  return path.join(xdg, "Scribe");
}

// --- Lazy DB handle -------------------------------------------------------

let db: DatabaseSync | null = null;
const stmts: Record<string, StatementSync> = {};

function getDb(): DatabaseSync {
  if (db) return db;
  const file = resolveDbPath();
  if (!existsSync(file)) {
    throw new Error(
      `Scribe database not found at ${file}. Open Scribe at least once to initialize it, or set SCRIBE_DB_PATH to point at the db file.`,
    );
  }
  // Read-only: the MCP server never mutates Scribe's state in Phase 1.
  // Writers (the Electron app) keep the WAL; readers see a consistent
  // snapshot without lock contention.
  db = new DatabaseSync(file, { readOnly: true });
  return db;
}

function prep(key: string, sql: string): StatementSync {
  let s = stmts[key];
  if (!s) {
    s = getDb().prepare(sql);
    stmts[key] = s;
  }
  return s;
}

// --- Queries --------------------------------------------------------------

export interface ListMeetingsOpts {
  fromMs?: number;
  toMs?: number;
  limit?: number;
}

export function listMeetings(opts: ListMeetingsOpts = {}): MeetingRow[] {
  const clauses: string[] = [];
  const args: unknown[] = [];
  if (opts.fromMs !== undefined) {
    clauses.push("started_at_ms >= ?");
    args.push(opts.fromMs);
  }
  if (opts.toMs !== undefined) {
    clauses.push("started_at_ms < ?");
    args.push(opts.toMs);
  }
  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const limit = Math.max(1, Math.min(opts.limit ?? 100, 500));
  const sql = `SELECT * FROM meetings ${where} ORDER BY started_at_ms DESC LIMIT ?`;
  args.push(limit);
  return getDb().prepare(sql).all(...(args as never[])) as unknown as MeetingRow[];
}

export function getMeeting(id: string): MeetingRow | null {
  const row = prep("getMeeting", "SELECT * FROM meetings WHERE id = ?").get(id);
  return (row as MeetingRow | undefined) ?? null;
}

export function listTranscript(meetingId: string): TranscriptRow[] {
  return prep(
    "listTranscript",
    "SELECT * FROM transcripts WHERE meeting_id = ? ORDER BY start_ms ASC",
  ).all(meetingId) as unknown as TranscriptRow[];
}

export function listSpeakers(meetingId: string): SpeakerRow[] {
  return prep(
    "listSpeakers",
    `SELECT meeting_id, speaker_id, display_name, sample_clip_path,
            voice_library_id, match_confidence, needs_review
       FROM speakers WHERE meeting_id = ?`,
  ).all(meetingId) as unknown as SpeakerRow[];
}

export function listTasks(meetingId: string): TaskRow[] {
  return prep(
    "listTasks",
    "SELECT * FROM tasks WHERE meeting_id = ? ORDER BY id ASC",
  ).all(meetingId) as unknown as TaskRow[];
}

export function listTagsForMeeting(meetingId: string): TagRow[] {
  return prep(
    "listTagsForMeeting",
    `SELECT t.* FROM tags t
       JOIN meeting_tags mt ON mt.tag_id = t.id
      WHERE mt.meeting_id = ?
      ORDER BY t.name ASC`,
  ).all(meetingId) as unknown as TagRow[];
}

/** Meeting ids carrying a given tag — used to re-materialize their note files
 *  after a global tag rename/delete (the front-matter `tags` are derived from
 *  this join). Capture BEFORE a delete cascades the meeting_tags rows away. */
export function listMeetingIdsForTag(tagId: string): string[] {
  return (
    prep(
      "listMeetingIdsForTag",
      "SELECT meeting_id FROM meeting_tags WHERE tag_id = ?",
    ).all(tagId) as Array<{ meeting_id: string }>
  ).map((r) => r.meeting_id);
}

export function listVoiceLibrary(): VoiceLibraryRow[] {
  return prep(
    "listVoiceLibrary",
    `SELECT id, display_name, email, is_me, dim, sample_clip_path, n_meetings,
            created_at_ms, updated_at_ms
       FROM voice_library ORDER BY display_name COLLATE NOCASE ASC`,
  ).all() as unknown as VoiceLibraryRow[];
}

export interface PersonRow extends VoiceLibraryRow {
  last_heard_ms: number | null;
  last_meeting_id: string | null;
  last_meeting_title: string | null;
}

export function getPerson(id: string): PersonRow | null {
  const row = prep(
    "getPerson",
    `SELECT vl.id, vl.display_name, vl.email, vl.is_me, vl.dim,
            vl.sample_clip_path, vl.n_meetings,
            vl.created_at_ms, vl.updated_at_ms,
            (SELECT MAX(m.started_at_ms) FROM speakers s
               JOIN meetings m ON m.id = s.meeting_id
              WHERE s.voice_library_id = vl.id) AS last_heard_ms,
            (SELECT m.id FROM speakers s
               JOIN meetings m ON m.id = s.meeting_id
              WHERE s.voice_library_id = vl.id
              ORDER BY m.started_at_ms DESC LIMIT 1) AS last_meeting_id,
            (SELECT m.title FROM speakers s
               JOIN meetings m ON m.id = s.meeting_id
              WHERE s.voice_library_id = vl.id
              ORDER BY m.started_at_ms DESC LIMIT 1) AS last_meeting_title
       FROM voice_library vl WHERE vl.id = ?`,
  ).get(id);
  return (row as PersonRow | undefined) ?? null;
}

export function listMeetingsForPerson(id: string, limit = 20): MeetingRow[] {
  return prep(
    "listMeetingsForPerson",
    `SELECT DISTINCT m.* FROM meetings m
       JOIN speakers s ON s.meeting_id = m.id
      WHERE s.voice_library_id = ?
      ORDER BY m.started_at_ms DESC LIMIT ?`,
  ).all(id, limit) as unknown as MeetingRow[];
}

// --- Search ---------------------------------------------------------------
//
// Uses the transcripts_fts virtual table the app maintains via triggers.
// Falls back to a LIKE-scan on titles only if the FTS table is missing
// (older DBs that pre-date the FTS migration).

export interface SearchHit {
  meeting_id: string;
  title: string;
  started_at_ms: number;
  snippet: string;
}

export function searchMeetings(opts: {
  query: string;
  fromMs?: number;
  toMs?: number;
  limit?: number;
}): SearchHit[] {
  const limit = Math.max(1, Math.min(opts.limit ?? 25, 100));
  const q = opts.query.trim();
  if (!q) return [];
  const dateClauses: string[] = [];
  const dateArgs: unknown[] = [];
  if (opts.fromMs !== undefined) {
    dateClauses.push("m.started_at_ms >= ?");
    dateArgs.push(opts.fromMs);
  }
  if (opts.toMs !== undefined) {
    dateClauses.push("m.started_at_ms < ?");
    dateArgs.push(opts.toMs);
  }
  const dateWhere = dateClauses.length ? `AND ${dateClauses.join(" AND ")}` : "";
  // FTS5: distinct per meeting (a single meeting can match many segments).
  // snippet() returns ~30-word excerpt around the first hit.
  try {
    const sql = `
      SELECT m.id AS meeting_id, m.title AS title, m.started_at_ms AS started_at_ms,
             snippet(transcripts_fts, 2, '«', '»', '…', 32) AS snippet
        FROM transcripts_fts
        JOIN meetings m ON m.id = transcripts_fts.meeting_id
       WHERE transcripts_fts MATCH ? ${dateWhere}
       GROUP BY m.id
       ORDER BY m.started_at_ms DESC
       LIMIT ?`;
    return getDb()
      .prepare(sql)
      .all(q, ...(dateArgs as never[]), limit) as unknown as SearchHit[];
  } catch {
    // FTS missing or query syntax invalid — fall back to title LIKE.
    const like = `%${q}%`;
    const sql = `
      SELECT m.id AS meeting_id, m.title AS title, m.started_at_ms AS started_at_ms,
             '' AS snippet
        FROM meetings m
       WHERE m.title LIKE ? ${dateWhere}
       ORDER BY m.started_at_ms DESC
       LIMIT ?`;
    return getDb()
      .prepare(sql)
      .all(like, ...(dateArgs as never[]), limit) as unknown as SearchHit[];
  }
}

// --- Aggregated tasks across meetings (for "open items this week") --------

export interface AggregatedTaskRow {
  id: number;
  meeting_id: string;
  meeting_title: string;
  meeting_started_at_ms: number;
  assignee_speaker_id: string | null;
  assignee_name: string | null;
  text: string;
  done: 0 | 1;
  priority: number;
  due_at_ms: number | null;
  created_at_ms: number;
}

export function listTasksAggregated(opts: {
  meetingId?: string;
  doneOnly?: boolean;
  openOnly?: boolean;
  sinceMs?: number;
  limit?: number;
}): AggregatedTaskRow[] {
  const clauses: string[] = [];
  const args: unknown[] = [];
  if (opts.meetingId) {
    clauses.push("t.meeting_id = ?");
    args.push(opts.meetingId);
  }
  if (opts.doneOnly) clauses.push("t.done = 1");
  if (opts.openOnly) clauses.push("t.done = 0");
  if (opts.sinceMs !== undefined) {
    clauses.push("m.started_at_ms >= ?");
    args.push(opts.sinceMs);
  }
  const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
  const limit = Math.max(1, Math.min(opts.limit ?? 200, 500));
  const sql = `
    SELECT t.id, t.meeting_id, m.title AS meeting_title,
           m.started_at_ms AS meeting_started_at_ms,
           t.assignee_speaker_id,
           (SELECT display_name FROM speakers s
             WHERE s.meeting_id = t.meeting_id
               AND s.speaker_id = t.assignee_speaker_id) AS assignee_name,
           t.text, t.done, t.priority, t.due_at_ms, t.created_at_ms
      FROM tasks t
      JOIN meetings m ON m.id = t.meeting_id
      ${where}
     ORDER BY m.started_at_ms DESC, t.id ASC
     LIMIT ?`;
  args.push(limit);
  return getDb().prepare(sql).all(...(args as never[])) as unknown as AggregatedTaskRow[];
}

// --- Calendar link --------------------------------------------------------

export function getLinkedEvent(meetingId: string): CalendarEventRow | null {
  const row = prep(
    "getLinkedEvent",
    "SELECT * FROM calendar_events WHERE meeting_id = ? LIMIT 1",
  ).get(meetingId);
  return (row as CalendarEventRow | undefined) ?? null;
}

// --- File-native note (kb_notes index) ------------------------------------
//
// The Markdown note files in the KB are the source of truth; the Electron app
// keeps a `kb_notes` index over them in this same DB. We read that index here
// so MCP note reads reflect the file-native content (incl. teammates' pulled
// edits) rather than the legacy summary_json column. The table may be absent
// on a DB that predates the file-native migration — treat that as "no note".

export interface IndexedNoteRow {
  id: string;
  repo: "company" | "personal";
  abs_path: string;
  body: string | null;
  action_items_json: string | null;
  tags_json: string | null;
  participants_json: string | null;
}

export function getNoteForMeeting(meetingId: string): IndexedNoteRow | null {
  try {
    const row = getDb()
      .prepare(
        `SELECT id, repo, abs_path, body, action_items_json, tags_json,
                participants_json
           FROM kb_notes WHERE id = ?`,
      )
      .get(meetingId);
    return (row as IndexedNoteRow | undefined) ?? null;
  } catch {
    // kb_notes doesn't exist yet (app hasn't run the migration) — fall back.
    return null;
  }
}

export interface NoteActionItemRow {
  meeting_id: string;
  meeting_title: string;
  meeting_started_at_ms: number | null;
  index: number;
  text: string;
  done: boolean;
  assignee: string | null;
  priority: number;
  due: string | null;
}

/** Flatten `action_items` front-matter across all indexed notes — the file-
 *  native task source (replaces the DB tasks table / listTasksAggregated). */
export function listAllNoteActionItems(opts: {
  meetingId?: string;
  openOnly?: boolean;
  sinceMs?: number;
  limit?: number;
}): NoteActionItemRow[] {
  let rows: Array<{
    id: string;
    title: string | null;
    date_ms: number | null;
    action_items_json: string | null;
  }>;
  try {
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (opts.meetingId) {
      where.push("id = ?");
      params.push(opts.meetingId);
    } else {
      // Exclude the loose personal-tasks sentinel note from the cross-meeting
      // task feed — those are surfaced by list_personal_tasks, not here.
      where.push("id != ?");
      params.push("personal-tasks");
    }
    if (opts.sinceMs != null) {
      where.push("date_ms >= ?");
      params.push(opts.sinceMs);
    }
    rows = getDb()
      .prepare(
        `SELECT id, title, date_ms, action_items_json FROM kb_notes
         ${where.length ? "WHERE " + where.join(" AND ") : ""}
         ORDER BY date_ms DESC`,
      )
      .all(...params) as typeof rows;
  } catch {
    return [];
  }
  const out: NoteActionItemRow[] = [];
  for (const r of rows) {
    let items: Array<{
      text: string;
      done?: boolean;
      assignee?: string | null;
      priority?: number;
      due?: string | null;
    }> = [];
    try {
      const parsed = JSON.parse(r.action_items_json ?? "[]");
      if (Array.isArray(parsed)) items = parsed;
    } catch {
      /* skip malformed */
    }
    items.forEach((it, index) => {
      if (opts.openOnly && it.done) return;
      out.push({
        meeting_id: r.id,
        meeting_title: r.title ?? "",
        meeting_started_at_ms: r.date_ms,
        index,
        text: it.text,
        done: !!it.done,
        assignee: it.assignee ?? null,
        priority: it.priority ?? 0,
        due: it.due ?? null,
      });
    });
  }
  return opts.limit ? out.slice(0, opts.limit) : out;
}

// =========================================================================
// WRITE LAYER (Phase 2)
// =========================================================================
//
// All writes are gated on the user's `mcp_allow_writes` setting, read on
// every call (cheap — settings.json is <1KB) so the user can flip the
// toggle without restarting Claude Desktop. Each write is logged to
// `${userData}/logs/mcp.log` as one JSON-line per call for the audit
// trail. We open a parallel writable handle so the read-only cached
// statements above aren't disturbed.

// --- Settings gate --------------------------------------------------------

interface ScribeSettings {
  mcp_allow_writes?: boolean;
  /** User-managed company KB folder (their own git clone / synced folder /
   *  Obsidian vault). When unset the app uses a managed default under userData. */
  kb_company_path?: string;
  [k: string]: unknown;
}

function readSettings(): ScribeSettings {
  const file = path.join(resolveUserDataDir(), "settings.json");
  if (!existsSync(file)) return {};
  try {
    return JSON.parse(readFileSync(file, "utf8")) as ScribeSettings;
  } catch {
    return {};
  }
}

/**
 * Resolve the user-managed company KB folder from settings.json (the same file
 * the write gate reads), mirroring Electron's getKbCompanyPath(). Null = no
 * folder configured, so the file-native layer falls back to the app-managed
 * default. Trimmed; empty becomes null.
 */
export function getKbCompanyPathSetting(): string | null {
  const v = readSettings().kb_company_path?.trim();
  return v ? v : null;
}

/** Per-meeting audio dir, mirroring Electron's `vault-paths.meetingMediaDir`:
 *  `<kb>/.scribe/media/<id>` when a KB is configured, else the legacy userData
 *  location. */
export function resolveMediaDir(meetingId: string): string {
  const kb = getKbCompanyPathSetting();
  return kb
    ? path.join(kb, ".scribe", "media", meetingId)
    : path.join(resolveUserDataDir(), "meetings", meetingId);
}

/**
 * Read the Electron app's settings.json to check whether writes are
 * currently allowed. Returns false on any read error (missing file,
 * malformed JSON, etc.) — fail-closed is the right default for a gate.
 */
export function readMcpAllowWrites(): boolean {
  const file = path.join(resolveUserDataDir(), "settings.json");
  if (!existsSync(file)) return false;
  try {
    const raw = readFileSync(file, "utf8");
    const parsed = JSON.parse(raw) as ScribeSettings;
    return parsed.mcp_allow_writes === true;
  } catch {
    return false;
  }
}

export class McpWritesDisabledError extends Error {
  constructor() {
    super(
      "Writes are disabled. Open Scribe → Settings → Intégration Claude and turn on \"Autoriser Claude à modifier\".",
    );
    this.name = "McpWritesDisabledError";
  }
}

// --- Audit log ------------------------------------------------------------

function logPath(): string {
  return path.join(resolveUserDataDir(), "logs", "mcp.log");
}

export interface AuditEntry {
  tool: string;
  args?: Record<string, unknown>;
  status: "ok" | "denied" | "error";
  durationMs?: number;
  result?: Record<string, unknown>;
  error?: string;
}

export function appendAudit(entry: AuditEntry): void {
  const line =
    JSON.stringify({ ts: Date.now(), ...entry }, (_k, v) =>
      // Trim verbose fields so the log stays scannable.
      typeof v === "string" && v.length > 200 ? v.slice(0, 200) + "…" : v,
    ) + "\n";
  try {
    mkdirSync(path.dirname(logPath()), { recursive: true });
    appendFileSync(logPath(), line, "utf8");
  } catch {
    // Audit log failures must not block writes — surfacing them would
    // be worse than losing a log line.
  }
}

// --- Writable DB handle ---------------------------------------------------

let writeDb: DatabaseSync | null = null;

function getWriteDb(): DatabaseSync {
  if (writeDb) return writeDb;
  const file = resolveDbPath();
  if (!existsSync(file)) {
    throw new Error(`Scribe database not found at ${file}.`);
  }
  // Default open mode = read+write. Same file the app uses; WAL handles
  // concurrent access. Foreign keys ON so cascades work the same way as
  // in the app.
  writeDb = new DatabaseSync(file);
  writeDb.exec("PRAGMA foreign_keys = ON;");
  return writeDb;
}

function prepW(key: string, sql: string): StatementSync {
  let s = writeStmts[key];
  if (!s) {
    s = getWriteDb().prepare(sql);
    writeStmts[key] = s;
  }
  return s;
}
const writeStmts: Record<string, StatementSync> = {};

/**
 * Atomic transaction wrapper. Used to make bulk write operations all-or-
 * nothing — if any individual write throws, the whole batch is rolled
 * back. node:sqlite has no built-in `db.transaction(fn)` helper (unlike
 * better-sqlite3), so we drive BEGIN/COMMIT/ROLLBACK manually.
 */
export function transaction<T>(fn: () => T): T {
  const db = getWriteDb();
  db.exec("BEGIN");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (e) {
    try {
      db.exec("ROLLBACK");
    } catch {
      /* swallow rollback errors so we surface the original cause */
    }
    throw e;
  }
}

// --- kb_notes index (file-native note layer) ------------------------------
//
// The Markdown note files are the source of truth; `kb_notes` is a rebuildable
// index the app keeps over them (see electron/services/kb-index.ts). When the
// MCP writes a note file directly (kb-notes.ts) it also refreshes this index
// row so reads (here + the app, once it picks up the file change) reflect the
// edit immediately — even with the app closed. DDL is identical to the app's so
// a write never diverges from a future rebuildKbIndex().

let kbNotesSchemaReady = false;

function ensureKbNotesSchema(): void {
  if (kbNotesSchemaReady) return;
  getWriteDb().exec(`
    CREATE TABLE IF NOT EXISTS kb_notes (
      id TEXT PRIMARY KEY,
      repo TEXT NOT NULL,
      abs_path TEXT NOT NULL,
      title TEXT,
      date_ms INTEGER,
      visibility TEXT,
      tags_json TEXT,
      participants_json TEXT,
      action_items_json TEXT,
      frontmatter_json TEXT,
      body TEXT,
      indexed_at_ms INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_kb_notes_date ON kb_notes(date_ms DESC);
    CREATE INDEX IF NOT EXISTS idx_kb_notes_repo ON kb_notes(repo);
  `);
  kbNotesSchemaReady = true;
}

export interface KbNoteIndexRow {
  id: string;
  repo: "company" | "personal";
  abs_path: string;
  title: string | null;
  date_ms: number | null;
  visibility: string | null;
  tags_json: string;
  participants_json: string;
  action_items_json: string;
  frontmatter_json: string;
  body: string;
}

/** Upsert a note's index row (mirror of upsertNote in kb-index.ts). */
export function upsertKbNote(row: KbNoteIndexRow): void {
  ensureKbNotesSchema();
  prepW(
    "upsertKbNote",
    `INSERT INTO kb_notes (id, repo, abs_path, title, date_ms, visibility,
       tags_json, participants_json, action_items_json, frontmatter_json,
       body, indexed_at_ms)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       repo = excluded.repo,
       abs_path = excluded.abs_path,
       title = excluded.title,
       date_ms = excluded.date_ms,
       visibility = excluded.visibility,
       tags_json = excluded.tags_json,
       participants_json = excluded.participants_json,
       action_items_json = excluded.action_items_json,
       frontmatter_json = excluded.frontmatter_json,
       body = excluded.body,
       indexed_at_ms = excluded.indexed_at_ms`,
  ).run(
    row.id,
    row.repo,
    row.abs_path,
    row.title,
    row.date_ms,
    row.visibility,
    row.tags_json,
    row.participants_json,
    row.action_items_json,
    row.frontmatter_json,
    row.body,
    Date.now(),
  );
}

/** Drop a note's index row (after deleting its file). */
export function deleteKbNote(id: string): void {
  ensureKbNotesSchema();
  prepW("deleteKbNote", "DELETE FROM kb_notes WHERE id = ?").run(id);
}

// --- Summary --------------------------------------------------------------

export interface SummaryInput {
  executive_summary: Array<{ topic: string; detail: string }>;
  full_summary: string;
  sections?: Array<{ title: string; content: string }>;
  decisions?: string[];
}

export function setSummary(meetingId: string, summary: SummaryInput): void {
  // Mirror the shape the Electron app writes via setSummary() in db.ts so
  // the renderer's MeetingSummary parser stays happy.
  const payload = JSON.stringify({
    executive_summary: summary.executive_summary,
    full_summary: summary.full_summary,
    sections: summary.sections ?? [],
    decisions: summary.decisions ?? [],
    generated_at_ms: Date.now(),
  });
  prepW(
    "setSummary",
    "UPDATE meetings SET summary_json = ? WHERE id = ?",
  ).run(payload, meetingId);
}

// --- Status + pipeline ----------------------------------------------------
//
// Mirror electron/services/db.ts setStatus() and updatePipeline(). The MCP
// `set_summary` tool uses these to flip a meeting to the terminal `done`
// state and stamp a notes badge in the same transaction — so "processed via
// Claude over MCP" is a real end state instead of a row stuck at `diarized`
// with an orphan summary.

export function setStatus(meetingId: string, status: MeetingStatus): void {
  prepW(
    "setStatus",
    "UPDATE meetings SET status = ? WHERE id = ?",
  ).run(status, meetingId);
}

/**
 * Read-modify-write merge into pipeline_json, same semantics as the app's
 * updatePipeline(): keys already on the row (e.g. notes_usage written by the
 * in-app pipeline) are preserved unless the patch overwrites them. Passing a
 * key as `undefined` clears it — JSON.stringify drops undefined values.
 */
export function updatePipeline(
  meetingId: string,
  patch: Partial<Pipeline>,
): void {
  const row = prepW(
    "getPipelineJson",
    "SELECT pipeline_json FROM meetings WHERE id = ?",
  ).get(meetingId) as { pipeline_json: string | null } | undefined;
  let current: Pipeline = {};
  if (row?.pipeline_json) {
    try {
      current = JSON.parse(row.pipeline_json) as Pipeline;
    } catch {
      current = {};
    }
  }
  const next: Pipeline = { ...current, ...patch };
  prepW(
    "updatePipeline",
    "UPDATE meetings SET pipeline_json = ? WHERE id = ?",
  ).run(JSON.stringify(next), meetingId);
}

// --- Meeting title --------------------------------------------------------

export function setMeetingTitle(meetingId: string, title: string): void {
  const trimmed = title.trim();
  if (!trimmed) throw new Error("title must not be empty");
  prepW(
    "setMeetingTitle",
    "UPDATE meetings SET title = ? WHERE id = ?",
  ).run(trimmed, meetingId);
}

// --- KB folder (filing) ---------------------------------------------------

/** File a meeting under a KB folder path (relative to its section root; null =
 *  loose). The note .md is physically relocated by writeMeetingNote(), which
 *  reads this column. Mirrors electron/services/db.ts setMeetingFolder (minus
 *  the visibility arg — a section change goes through setMeetingVisibility). */
export function setMeetingKbFolder(
  meetingId: string,
  kbFolder: string | null,
): void {
  prepW(
    "setMeetingKbFolder",
    "UPDATE meetings SET kb_folder = ? WHERE id = ?",
  ).run(kbFolder && kbFolder.trim() ? kbFolder.trim() : null, meetingId);
}

// --- Key points (bullets) -------------------------------------------------

/**
 * Replace a meeting's condensed "key points". Pass an array of bullet
 * strings (inline markdown allowed); empty entries are dropped and an empty
 * result clears the column. Mirrors the bullets_json the Electron notes pass
 * writes via setBullets() in electron/services/db.ts.
 */
export function setBullets(meetingId: string, bullets: string[]): void {
  const cleaned = bullets.map((b) => b.trim()).filter((b) => b.length > 0);
  prepW(
    "setBullets",
    "UPDATE meetings SET bullets_json = ? WHERE id = ?",
  ).run(cleaned.length > 0 ? JSON.stringify(cleaned) : null, meetingId);
}

// --- Scratch pad ----------------------------------------------------------

/** Replace a meeting's free-form scratch pad text. Empty string clears it. */
export function setScratchpad(meetingId: string, text: string): void {
  prepW(
    "setScratchpad",
    "UPDATE meetings SET scratchpad = ? WHERE id = ?",
  ).run(text.length > 0 ? text : null, meetingId);
}

// --- Tasks (action items) -------------------------------------------------

export function addActionItem(opts: {
  meetingId: string;
  text: string;
  assigneeSpeakerId?: string | null;
}): TaskRow {
  const text = opts.text.trim();
  if (!text) throw new Error("action item text must not be empty");
  // Validate the speaker belongs to this meeting — keeps the task table
  // consistent with the speakers table the way the app does.
  if (opts.assigneeSpeakerId) {
    const check = prepW(
      "checkSpeakerInMeeting",
      "SELECT 1 FROM speakers WHERE meeting_id = ? AND speaker_id = ?",
    ).get(opts.meetingId, opts.assigneeSpeakerId);
    if (!check) {
      throw new Error(
        `speaker ${opts.assigneeSpeakerId} not found in meeting ${opts.meetingId}`,
      );
    }
  }
  const now = Date.now();
  const res = prepW(
    "insertTask",
    `INSERT INTO tasks (meeting_id, assignee_speaker_id, text, done, created_at_ms)
     VALUES (?, ?, ?, 0, ?)`,
  ).run(opts.meetingId, opts.assigneeSpeakerId ?? null, text, now);
  const id = Number(res.lastInsertRowid);
  return {
    id,
    meeting_id: opts.meetingId,
    assignee_speaker_id: opts.assigneeSpeakerId ?? null,
    text,
    done: 0,
    priority: 0,
    due_at_ms: null,
    created_at_ms: now,
  };
}

export function setActionItemDone(taskId: number, done: boolean): void {
  prepW(
    "setTaskDone",
    "UPDATE tasks SET done = ? WHERE id = ?",
  ).run(done ? 1 : 0, taskId);
}

export function deleteActionItem(taskId: number): void {
  prepW("deleteTask", "DELETE FROM tasks WHERE id = ?").run(taskId);
}

export function getTask(taskId: number): TaskRow | null {
  const row = prepW("getTask", "SELECT * FROM tasks WHERE id = ?").get(taskId);
  return (row as TaskRow | undefined) ?? null;
}

// --- Tags -----------------------------------------------------------------

export function findOrCreateTag(name: string): TagRow {
  const trimmed = name.trim().replace(/^#+/, "");
  if (!trimmed) throw new Error("tag name must not be empty");
  // Existing tag (case-insensitive match, same as the app)
  const existing = prepW(
    "findTagByName",
    "SELECT * FROM tags WHERE name = ? COLLATE NOCASE LIMIT 1",
  ).get(trimmed) as TagRow | undefined;
  if (existing) return existing;
  const id = randomUUID();
  const now = Date.now();
  prepW(
    "insertTag",
    `INSERT INTO tags (id, name, color, auto, created_at_ms)
     VALUES (?, ?, NULL, 0, ?)`,
  ).run(id, trimmed, now);
  return {
    id,
    name: trimmed,
    color: null,
    auto: 0,
    created_at_ms: now,
  };
}

export function attachTagToMeeting(meetingId: string, tagId: string): void {
  // INSERT OR IGNORE matches the app's idempotent behaviour. auto = 0
  // because Claude is acting on the user's behalf — not the diarisation
  // auto-tag pipeline, which is reserved for the LLM tag-attach flow.
  prepW(
    "attachTag",
    `INSERT OR IGNORE INTO meeting_tags (meeting_id, tag_id, auto)
     VALUES (?, ?, 0)`,
  ).run(meetingId, tagId);
}

export function detachTagFromMeeting(meetingId: string, tagId: string): void {
  prepW(
    "detachTag",
    "DELETE FROM meeting_tags WHERE meeting_id = ? AND tag_id = ?",
  ).run(meetingId, tagId);
}

// --- Speakers -------------------------------------------------------------

export function renameSpeaker(opts: {
  meetingId: string;
  speakerId: string;
  displayName: string;
}): void {
  const name = opts.displayName.trim();
  if (!name) throw new Error("display_name must not be empty");
  prepW(
    "renameSpeaker",
    "UPDATE speakers SET display_name = ? WHERE meeting_id = ? AND speaker_id = ?",
  ).run(name, opts.meetingId, opts.speakerId);
}

// =========================================================================
// WRITE LAYER — extended coverage (Phase 3)
// =========================================================================
//
// Mirrors the remaining electron/services/db.ts + tree.ts data operations so
// the MCP surface matches what the user can do in the app for DATA actions:
// rich action-item fields, personal tasks, global tags, the people/voice
// library, calendar links, folders, and meeting organization. Pure SQLite —
// live-service actions (recording, transcription, notes generation, calendar
// OAuth, voice-similarity matching) are intentionally out of scope; a
// DB-direct process can't reach the running app's services. UI refresh after
// these writes rides the existing audit-log watch
// (electron/services/mcp-watch.ts), exactly like the Phase 2 writes above.

// --- Action item rich fields ---------------------------------------------

export function setTaskPriority(taskId: number, priority: number): void {
  prepW("setTaskPriority", "UPDATE tasks SET priority = ? WHERE id = ?").run(
    priority,
    taskId,
  );
}

export function setTaskDueDate(taskId: number, dueAtMs: number | null): void {
  prepW("setTaskDueDate", "UPDATE tasks SET due_at_ms = ? WHERE id = ?").run(
    dueAtMs,
    taskId,
  );
}

export function setTaskAssignee(taskId: number, speakerId: string | null): void {
  // Validate the speaker belongs to the task's meeting, mirroring addActionItem.
  if (speakerId) {
    const task = getTask(taskId);
    if (!task) throw new Error(`No task with id ${taskId}`);
    const check = prepW(
      "checkSpeakerForTask",
      "SELECT 1 FROM speakers WHERE meeting_id = ? AND speaker_id = ?",
    ).get(task.meeting_id, speakerId);
    if (!check) {
      throw new Error(
        `speaker ${speakerId} not found in meeting ${task.meeting_id}`,
      );
    }
  }
  prepW(
    "setTaskAssignee",
    "UPDATE tasks SET assignee_speaker_id = ? WHERE id = ?",
  ).run(speakerId, taskId);
}

export function updateTaskText(taskId: number, text: string): void {
  const trimmed = text.trim();
  if (!trimmed) throw new Error("task text must not be empty");
  prepW("updateTaskText", "UPDATE tasks SET text = ? WHERE id = ?").run(
    trimmed,
    taskId,
  );
}

// --- Personal tasks (standalone, not meeting-scoped) ----------------------

export interface PersonalTaskRow {
  id: number;
  text: string;
  done: 0 | 1;
  due_at_ms: number | null;
  created_at_ms: number;
}

export function listPersonalTasks(): PersonalTaskRow[] {
  return prep(
    "listPersonalTasks",
    "SELECT * FROM personal_tasks ORDER BY done ASC, created_at_ms ASC",
  ).all() as unknown as PersonalTaskRow[];
}

export function getPersonalTask(id: number): PersonalTaskRow | null {
  const row = prepW(
    "getPersonalTask",
    "SELECT * FROM personal_tasks WHERE id = ?",
  ).get(id);
  return (row as PersonalTaskRow | undefined) ?? null;
}

export function createPersonalTask(
  text: string,
  dueAtMs: number | null,
): PersonalTaskRow {
  const trimmed = text.trim();
  if (!trimmed) throw new Error("personal task text must not be empty");
  const now = Date.now();
  const res = prepW(
    "insertPersonalTask",
    "INSERT INTO personal_tasks (text, done, due_at_ms, created_at_ms) VALUES (?, 0, ?, ?)",
  ).run(trimmed, dueAtMs, now);
  return {
    id: Number(res.lastInsertRowid),
    text: trimmed,
    done: 0,
    due_at_ms: dueAtMs,
    created_at_ms: now,
  };
}

export function setPersonalTaskDone(id: number, done: boolean): void {
  prepW(
    "setPersonalTaskDone",
    "UPDATE personal_tasks SET done = ? WHERE id = ?",
  ).run(done ? 1 : 0, id);
}

export function updatePersonalTask(
  id: number,
  text: string,
  dueAtMs: number | null,
): void {
  const trimmed = text.trim();
  if (!trimmed) throw new Error("personal task text must not be empty");
  prepW(
    "updatePersonalTask",
    "UPDATE personal_tasks SET text = ?, due_at_ms = ? WHERE id = ?",
  ).run(trimmed, dueAtMs, id);
}

export function deletePersonalTask(id: number): void {
  prepW("deletePersonalTask", "DELETE FROM personal_tasks WHERE id = ?").run(id);
}

// --- Tags (global management) ---------------------------------------------

export interface TagWithCount extends TagRow {
  n_meetings: number;
}

export function listAllTags(): TagWithCount[] {
  return prep(
    "listAllTags",
    `SELECT t.*,
            (SELECT COUNT(*) FROM meeting_tags mt WHERE mt.tag_id = t.id) AS n_meetings
       FROM tags t ORDER BY t.name COLLATE NOCASE ASC`,
  ).all() as unknown as TagWithCount[];
}

export function getTag(id: string): TagRow | null {
  const row = prepW("getTag", "SELECT * FROM tags WHERE id = ?").get(id);
  return (row as TagRow | undefined) ?? null;
}

export function renameTag(id: string, name: string): void {
  const trimmed = name.trim().replace(/^#+/, "");
  if (!trimmed) throw new Error("tag name must not be empty");
  prepW("renameTag", "UPDATE tags SET name = ? WHERE id = ?").run(trimmed, id);
}

export function setTagColor(id: string, color: string | null): void {
  prepW("setTagColor", "UPDATE tags SET color = ? WHERE id = ?").run(color, id);
}

export function deleteTag(id: string): void {
  // meeting_tags rows referencing this tag cascade away via the FK.
  prepW("deleteTag", "DELETE FROM tags WHERE id = ?").run(id);
}

// --- People / voice library -----------------------------------------------

export function getPersonRow(id: string): VoiceLibraryRow | null {
  const row = prepW(
    "getPersonRow",
    `SELECT id, display_name, email, is_me, dim, sample_clip_path, n_meetings,
            created_at_ms, updated_at_ms
       FROM voice_library WHERE id = ?`,
  ).get(id);
  return (row as VoiceLibraryRow | undefined) ?? null;
}

export function renamePerson(id: string, displayName: string): void {
  const name = displayName.trim();
  if (!name) throw new Error("display_name must not be empty");
  prepW(
    "renamePerson",
    "UPDATE voice_library SET display_name = ?, updated_at_ms = ? WHERE id = ?",
  ).run(name, Date.now(), id);
}

/** Overwrite (or clear, with null) a person's email. Mirrors electron
 *  updatePersonEmail — lowercased, trimmed, empty becomes null. */
export function setPersonEmail(id: string, email: string | null): void {
  const clean = email?.trim().toLowerCase() || null;
  prepW(
    "setPersonEmail",
    "UPDATE voice_library SET email = ?, updated_at_ms = ? WHERE id = ?",
  ).run(clean, Date.now(), id);
}

export function deletePerson(id: string): void {
  // voice_centroids cascade; speakers.voice_library_id is set NULL by FK.
  prepW("deletePerson", "DELETE FROM voice_library WHERE id = ?").run(id);
}

/** Mark one person as "you" (clearing any previous one), or pass null to clear
 *  the flag entirely. Mirrors electron markLibraryEntryAsMe — enforces the
 *  single-"me" invariant. */
export function markPersonAsMe(id: string | null): void {
  prepW("clearMe", "UPDATE voice_library SET is_me = 0 WHERE is_me = 1").run();
  if (id) {
    prepW("setMeById", "UPDATE voice_library SET is_me = 1 WHERE id = ?").run(id);
  }
}

// --- Calendar links --------------------------------------------------------

export function listCalendarEvents(
  fromMs: number,
  toMs: number,
): CalendarEventRow[] {
  // Events overlapping the [fromMs, toMs) window.
  return prep(
    "listCalendarEventsRange",
    `SELECT * FROM calendar_events
      WHERE end_at_ms > ? AND start_at_ms < ?
      ORDER BY start_at_ms ASC`,
  ).all(fromMs, toMs) as unknown as CalendarEventRow[];
}

export function getCalendarEvent(id: string): CalendarEventRow | null {
  const row = prepW(
    "getCalendarEvent",
    "SELECT * FROM calendar_events WHERE id = ?",
  ).get(id);
  return (row as CalendarEventRow | undefined) ?? null;
}

/** Link a calendar event to a meeting. The meeting↔event relation is 1:1 in
 *  the app, so any prior event linked to this meeting is cleared first. */
export function linkCalendarEventToMeeting(
  eventId: string,
  meetingId: string,
): void {
  transaction(() => {
    prepW(
      "clearMeetingLinkBeforeLink",
      "UPDATE calendar_events SET meeting_id = NULL WHERE meeting_id = ?",
    ).run(meetingId);
    prepW(
      "linkCalendarEvent",
      "UPDATE calendar_events SET meeting_id = ? WHERE id = ?",
    ).run(meetingId, eventId);
  });
}

export function clearLinkForMeeting(meetingId: string): void {
  prepW(
    "clearLinkForMeeting",
    "UPDATE calendar_events SET meeting_id = NULL WHERE meeting_id = ?",
  ).run(meetingId);
}

// --- Folders + meeting organization ---------------------------------------

export interface FolderRow {
  id: string;
  parent_id: string | null;
  name: string;
  position: number;
  created_at_ms: number;
  auto_tag_id: string | null;
}

export function listFolders(): FolderRow[] {
  return prep(
    "listFolders",
    `SELECT id, parent_id, name, position, created_at_ms, auto_tag_id
       FROM folders ORDER BY parent_id, position ASC, name ASC`,
  ).all() as unknown as FolderRow[];
}

export function getFolder(id: string): FolderRow | null {
  const row = prepW(
    "getFolder",
    `SELECT id, parent_id, name, position, created_at_ms, auto_tag_id
       FROM folders WHERE id = ?`,
  ).get(id);
  return (row as FolderRow | undefined) ?? null;
}

/** Count of items (subfolders + meetings) directly under a parent — used to
 *  append new/moved items to the end of that parent's list. */
function countChildren(parentId: string | null): number {
  const f = prepW(
    "countChildFolders",
    "SELECT COUNT(*) AS n FROM folders WHERE parent_id IS ?",
  ).get(parentId) as { n: number } | undefined;
  const m = prepW(
    "countChildMeetings",
    "SELECT COUNT(*) AS n FROM meetings WHERE folder_id IS ?",
  ).get(parentId) as { n: number } | undefined;
  return (f?.n ?? 0) + (m?.n ?? 0);
}

export function createFolder(name: string, parentId: string | null): FolderRow {
  const clean = name.trim() || "Untitled folder";
  const id = randomUUID();
  const now = Date.now();
  const position = countChildren(parentId);
  prepW(
    "insertFolder",
    "INSERT INTO folders (id, parent_id, name, position, created_at_ms) VALUES (?, ?, ?, ?, ?)",
  ).run(id, parentId, clean, position, now);
  return {
    id,
    parent_id: parentId,
    name: clean,
    position,
    created_at_ms: now,
    auto_tag_id: null,
  };
}

export function renameFolder(id: string, name: string): void {
  const next = name.trim();
  if (!next) throw new Error("folder name must not be empty");
  prepW("renameFolder", "UPDATE folders SET name = ? WHERE id = ?").run(next, id);
}

/** Delete a folder, promoting its children (subfolders + meetings) up to the
 *  deleted folder's parent. Mirrors electron tree.ts deleteFolder, minus the
 *  cosmetic sibling renumbering. */
export function deleteFolder(id: string): void {
  const folder = getFolder(id);
  if (!folder) throw new Error(`No folder with id ${id}`);
  const parent = folder.parent_id;
  transaction(() => {
    prepW(
      "reparentChildFolders",
      "UPDATE folders SET parent_id = ? WHERE parent_id IS ?",
    ).run(parent, id);
    prepW(
      "reparentChildMeetings",
      "UPDATE meetings SET folder_id = ? WHERE folder_id IS ?",
    ).run(parent, id);
    prepW("deleteFolder", "DELETE FROM folders WHERE id = ?").run(id);
  });
}

/** Move a meeting into a folder (null = root), appended to the end. */
export function moveMeetingToFolder(
  meetingId: string,
  folderId: string | null,
): void {
  if (folderId && !getFolder(folderId)) {
    throw new Error(`No folder with id ${folderId}`);
  }
  const position = countChildren(folderId);
  prepW(
    "moveMeeting",
    "UPDATE meetings SET folder_id = ?, position = ? WHERE id = ?",
  ).run(folderId, position, meetingId);
}

export function setMeetingPinned(meetingId: string, pinned: boolean): void {
  prepW(
    "setMeetingPinned",
    "UPDATE meetings SET pinned = ? WHERE id = ?",
  ).run(pinned ? 1 : 0, meetingId);
}

export function setMeetingTemplate(
  meetingId: string,
  templateId: string | null,
): void {
  prepW(
    "setMeetingTemplate",
    "UPDATE meetings SET notes_template_id = ? WHERE id = ?",
  ).run(templateId, meetingId);
}

export function setMeetingVisibility(
  meetingId: string,
  visibility: "company" | "personal",
): void {
  prepW(
    "setMeetingVisibility",
    "UPDATE meetings SET visibility = ? WHERE id = ?",
  ).run(visibility, meetingId);
}

// --- Meeting deletion ------------------------------------------------------

/** Delete a meeting row. transcripts/speakers/tasks cascade via FK;
 *  calendar_events.meeting_id is set NULL. Audio files on disk are removed by
 *  the caller (the tool handler), mirroring electron/ipc/meetings.ts. */
export function deleteMeeting(id: string): void {
  prepW("deleteMeeting", "DELETE FROM meetings WHERE id = ?").run(id);
}
