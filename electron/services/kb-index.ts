import { existsSync, watch, type FSWatcher } from "node:fs";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { broadcast, broadcastTreeInvalidated } from "./broadcast.js";
import { initDb } from "./db.js";
import { resolveCompanyKbPaths } from "./kb-git.js";
import { readNoteFile, scanMeetingNotes, type ParsedNote } from "./kb-store.js";

/**
 * SQLite index over the file-native note layer (see docs/file-native-kb.md).
 *
 * The Markdown files in company/ + private/ are the source of truth; this
 * table is a *rebuildable cache* for fast tree/list/search queries — it can be
 * dropped and regenerated from the files at any time. It is additive: it
 * touches no existing table, so Phase 1 changes nothing about the current
 * SQLite-backed read/write paths. The renderer/MCP flip to reading from here
 * happens in Phase 2.
 *
 * Collaboration mechanism: a git pull mutates the .md files on disk, the
 * watcher below re-indexes them, and a broadcast tells renderers to refetch —
 * so a teammate's pushed edit shows up locally with no DB reconciliation.
 */

export const KB_INDEX_INVALIDATED = "kb:indexInvalidated";

let schemaReady = false;

function ensureSchema(): void {
  if (schemaReady) return;
  const db = initDb();
  db.exec(`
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
  schemaReady = true;
}

function toMs(date?: string): number | null {
  if (!date) return null;
  const t = new Date(date).getTime();
  return Number.isNaN(t) ? null : t;
}

function upsertNote(repo: "company" | "personal", note: ParsedNote): void {
  const fm = note.frontMatter;
  if (!fm?.id) return;
  initDb()
    .prepare(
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
    )
    .run(
      fm.id,
      repo,
      note.absPath,
      fm.title ?? null,
      toMs(fm.date),
      fm.visibility ?? repo,
      JSON.stringify(fm.tags ?? []),
      JSON.stringify(fm.participants ?? []),
      JSON.stringify(fm.action_items ?? []),
      JSON.stringify(fm),
      note.body,
      Date.now(),
    );
}

/** Drop and regenerate the whole index from the note files on disk. Cheap for
 *  a text repo; Phase 1 keeps it simple (full rebuild on any change). */
export async function rebuildKbIndex(): Promise<{
  company: number;
  personal: number;
}> {
  ensureSchema();
  const paths = await resolveCompanyKbPaths();
  const company = existsSync(paths.company)
    ? await scanMeetingNotes(paths.company)
    : [];
  const personal = existsSync(paths.privateDir)
    ? await scanMeetingNotes(paths.privateDir)
    : [];
  const db = initDb();
  db.exec("DELETE FROM kb_notes");
  for (const n of company) upsertNote("company", n);
  for (const n of personal) upsertNote("personal", n);
  broadcast(KB_INDEX_INVALIDATED);
  // Also nudge the standard refresh path so the open meeting's detail (which
  // now reads its note from the index) refetches — covers git pulls bringing
  // teammates' edits.
  broadcastTreeInvalidated();
  return { company: company.length, personal: personal.length };
}

/** Re-index a single note file immediately (after the app writes it), so the
 *  index is fresh without waiting for the debounced watcher. */
export async function reindexNoteFile(
  repo: "company" | "personal",
  absPath: string,
): Promise<void> {
  ensureSchema();
  try {
    const note = await readNoteFile(absPath);
    if (note.frontMatter?.id) {
      upsertNote(repo, note);
      broadcast(KB_INDEX_INVALIDATED);
      broadcastTreeInvalidated();
    }
  } catch {
    /* malformed file — leave the index as-is */
  }
}

/** The file-native note content for a meeting (the canonical source the app
 *  renders instead of the DB columns): the Markdown body + the key-points
 *  bullets from front-matter. Null when the meeting has no note file yet. */
export function getIndexedNote(
  meetingId: string,
): { body: string; key_points: string[] } | null {
  ensureSchema();
  const row = initDb()
    .prepare("SELECT body, frontmatter_json FROM kb_notes WHERE id = ?")
    .get(meetingId) as
    | { body: string | null; frontmatter_json: string | null }
    | undefined;
  if (!row) return null;
  let key_points: string[] = [];
  try {
    const fm = JSON.parse(row.frontmatter_json ?? "{}") as {
      key_points?: unknown;
    };
    if (Array.isArray(fm.key_points)) {
      key_points = fm.key_points.filter(
        (x): x is string => typeof x === "string",
      );
    }
  } catch {
    /* ignore malformed front-matter */
  }
  return { body: row.body ?? "", key_points };
}

/** Locate a meeting's note file (repo + absolute path) from the index, for
 *  e.g. fetching its git history. Null when the meeting has no note file. */
export function getNoteLocation(
  meetingId: string,
): { repo: "company" | "personal"; absPath: string } | null {
  ensureSchema();
  const row = initDb()
    .prepare("SELECT repo, abs_path FROM kb_notes WHERE id = ?")
    .get(meetingId) as { repo: string; abs_path: string } | undefined;
  return row
    ? { repo: row.repo as "company" | "personal", absPath: row.abs_path }
    : null;
}

export interface KbEntry {
  kind: "meeting" | "doc";
  title: string;
  /** Set for kind="meeting" — selects that meeting in the app. */
  meetingId?: string;
  /** Set for kind="doc" — absolute path, opened in the OS editor. */
  path?: string;
}

/** The KB contents grouped by section, for the sidebar browser: meeting notes
 *  (from the index) + reference docs (scanned from each repo's reference/). */
export async function listKbEntries(): Promise<{
  company: KbEntry[];
  personal: KbEntry[];
}> {
  ensureSchema();
  const paths = await resolveCompanyKbPaths();
  const out = { company: [] as KbEntry[], personal: [] as KbEntry[] };

  const meetings = initDb()
    .prepare("SELECT id, repo, title FROM kb_notes ORDER BY date_ms DESC")
    .all() as Array<{ id: string; repo: string; title: string | null }>;
  for (const m of meetings) {
    const entry: KbEntry = {
      kind: "meeting",
      title: m.title ?? "Untitled",
      meetingId: m.id,
    };
    (m.repo === "company" ? out.company : out.personal).push(entry);
  }

  for (const [repo, dir] of [
    ["company", paths.company],
    ["personal", paths.privateDir],
  ] as const) {
    const refDir = path.join(dir, "reference");
    try {
      for (const name of await readdir(refDir)) {
        if (!name.endsWith(".md")) continue;
        out[repo].push({
          kind: "doc",
          title: name.replace(/\.md$/, ""),
          path: path.join(refDir, name),
        });
      }
    } catch {
      /* no reference/ dir in this repo */
    }
  }
  return out;
}

// --- Watcher --------------------------------------------------------------

let watchers: FSWatcher[] = [];
let debounceTimer: NodeJS.Timeout | null = null;

function scheduleReindex(): void {
  if (debounceTimer) return;
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    void rebuildKbIndex().catch(() => undefined);
  }, 300);
}

/** Build the index once, then watch both repos' meetings/ dirs and re-index on
 *  any change (incl. git pulls bringing teammates' edits). Safe to call when
 *  the KB isn't configured yet — it just indexes nothing and watches nothing. */
export async function startKbIndexWatcher(): Promise<void> {
  ensureSchema();
  await rebuildKbIndex().catch(() => undefined);
  stopKbIndexWatcher();
  const paths = await resolveCompanyKbPaths();
  for (const dir of [
    path.join(paths.company, "meetings"),
    path.join(paths.privateDir, "meetings"),
  ]) {
    if (!existsSync(dir)) continue;
    try {
      watchers.push(watch(dir, { persistent: false }, () => scheduleReindex()));
    } catch {
      /* a failed watch must not crash startup */
    }
  }
}

export function stopKbIndexWatcher(): void {
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  for (const w of watchers) {
    try {
      w.close();
    } catch {
      /* ignore */
    }
  }
  watchers = [];
}
