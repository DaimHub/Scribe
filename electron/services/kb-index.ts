import { existsSync, watch, type Dirent, type FSWatcher } from "node:fs";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { broadcast, broadcastTreeInvalidated } from "./broadcast.js";
import { initDb } from "./db.js";
import { resolveCompanyKbPaths } from "./kb-git.js";
import {
  readNoteFile,
  scanMeetingNotes,
  type NoteActionItem,
  type ParsedNote,
} from "./kb-store.js";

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
    ? await scanMeetingNotes(paths.company, [paths.privateDir])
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
export function getIndexedNote(meetingId: string):
  | {
      body: string;
      key_points: string[];
      action_items: NoteActionItem[];
      scratchpad: string;
    }
  | null {
  ensureSchema();
  const row = initDb()
    .prepare("SELECT body, frontmatter_json FROM kb_notes WHERE id = ?")
    .get(meetingId) as
    | { body: string | null; frontmatter_json: string | null }
    | undefined;
  if (!row) return null;
  let key_points: string[] = [];
  let action_items: NoteActionItem[] = [];
  let scratchpad = "";
  try {
    const fm = JSON.parse(row.frontmatter_json ?? "{}") as {
      key_points?: unknown;
      action_items?: unknown;
      scratchpad?: unknown;
    };
    if (Array.isArray(fm.key_points)) {
      key_points = fm.key_points.filter(
        (x): x is string => typeof x === "string",
      );
    }
    if (Array.isArray(fm.action_items)) {
      action_items = fm.action_items as NoteActionItem[];
    }
    if (typeof fm.scratchpad === "string") scratchpad = fm.scratchpad;
  } catch {
    /* ignore malformed front-matter */
  }
  return { body: row.body ?? "", key_points, action_items, scratchpad };
}

export interface IndexedActionItem extends NoteActionItem {
  meeting_id: string;
  meeting_title: string;
  meeting_started_at_ms: number | null;
  /** Position in the note's action_items array — the stable edit key. */
  index: number;
}

/** Flatten every note's `action_items` front-matter across the index — the
 *  global Tasks view's source (replaces the DB tasks table). Personal todos in
 *  the `personal-tasks` sentinel note are included like any other note. */
export function listAllActionItems(): IndexedActionItem[] {
  ensureSchema();
  const rows = initDb()
    .prepare(
      "SELECT id, title, date_ms, action_items_json FROM kb_notes ORDER BY date_ms DESC",
    )
    .all() as Array<{
    id: string;
    title: string | null;
    date_ms: number | null;
    action_items_json: string | null;
  }>;
  const out: IndexedActionItem[] = [];
  for (const r of rows) {
    let items: NoteActionItem[] = [];
    try {
      const parsed = JSON.parse(r.action_items_json ?? "[]");
      if (Array.isArray(parsed)) items = parsed as NoteActionItem[];
    } catch {
      /* skip malformed */
    }
    items.forEach((it, index) => {
      out.push({
        ...it,
        meeting_id: r.id,
        meeting_title: r.title ?? "",
        meeting_started_at_ms: r.date_ms,
        index,
      });
    });
  }
  return out;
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

/** Drop a note from the index (e.g. when its backing meeting is deleted) so the
 *  sidebar / file-tree stops listing it as an orphan. */
export function removeIndexedNote(id: string): void {
  ensureSchema();
  initDb().prepare("DELETE FROM kb_notes WHERE id = ?").run(id);
}

/** Meeting notes whose file currently lives at `absPrefix` or under it. Used to
 *  re-file meetings after a folder/file is moved on disk (the index still holds
 *  the pre-move paths at call time, so callers pass the OLD absolute path). */
export function notesUnderPath(
  absPrefix: string,
): { id: string; repo: "company" | "personal"; absPath: string }[] {
  ensureSchema();
  const p = path.resolve(absPrefix);
  const rows = initDb()
    .prepare("SELECT id, repo, abs_path FROM kb_notes")
    .all() as { id: string; repo: string; abs_path: string }[];
  return rows
    .filter((r) => {
      const a = path.resolve(r.abs_path);
      return a === p || a.startsWith(p + path.sep);
    })
    .map((r) => ({
      id: r.id,
      repo: r.repo as "company" | "personal",
      absPath: r.abs_path,
    }));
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

// --- File-tree browser ----------------------------------------------------

export interface KbTreeNode {
  name: string;
  /** Absolute path — opened in the OS editor on click (files only). */
  path: string;
  type: "file" | "dir";
  /** Present (possibly empty) for type="dir". */
  children?: KbTreeNode[];
}

/** Dirs/files never surfaced in the KB tree. `meetings/` is excluded because
 *  meeting notes are listed separately (from the index, as meetings), not as
 *  raw docs. */
const KB_TREE_SKIP = new Set([
  ".git",
  ".obsidian",
  ".trash",
  "node_modules",
  "meetings",
]);

/** Recursively walk a KB folder into a Markdown-only tree. Dirs with no `.md`
 *  descendant are pruned, dotfiles + the skip set are ignored, and a node
 *  budget + depth cap keep a huge vault from blowing up the renderer. */
async function walkKbDir(
  dir: string,
  depth: number,
  budget: { n: number },
  skip: Set<string>,
  meetingId8s: Set<string>,
): Promise<KbTreeNode[]> {
  if (depth > 12 || budget.n <= 0) return [];
  let ents: Dirent[];
  try {
    ents = await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const dirs: KbTreeNode[] = [];
  const files: KbTreeNode[] = [];
  for (const ent of ents) {
    if (budget.n <= 0) break;
    const name = ent.name;
    if (name.startsWith(".") || KB_TREE_SKIP.has(name)) continue;
    const abs = path.join(dir, name);
    if (ent.isDirectory()) {
      // Keep every folder (even empty) — folders are organizational units the
      // user records meetings into, and `+New folder` must show its result.
      const children = await walkKbDir(
        abs,
        depth + 1,
        budget,
        skip,
        meetingId8s,
      );
      dirs.push({ name, path: abs, type: "dir", children });
    } else if (ent.isFile() && /\.(md|markdown)$/i.test(name)) {
      // A materialized meeting note is rendered as a meeting row (from the DB),
      // not as a doc — skip it here so the tree doesn't double-list it. Two
      // independent guards, because the two sources can drift apart:
      //   1. the indexed abs_path (exact + fast, but a rebuildable cache that
      //      lags after a folder move until the next full reindex), and
      //   2. the note's intrinsic id suffix — `meetingNotePath` always names a
      //      note `<date>-<slug>-<id8>.md`, and that id8 survives moves/renames.
      // Without (2), a freshly-moved meeting note whose stale index abs_path no
      // longer matches its real path double-lists as a phantom "doc" (the
      // meeting row is re-filed by kb_folder, the file is shown again as a doc)
      // until something triggers a full rebuildKbIndex.
      if (skip.has(path.resolve(abs))) continue;
      const id8 = name.match(/-([0-9A-Za-z_]{8})\.(?:md|markdown)$/i)?.[1];
      if (id8 && meetingId8s.has(id8)) continue;
      budget.n -= 1;
      files.push({
        name: name.replace(/\.(md|markdown)$/i, ""),
        path: abs,
        type: "file",
      });
    }
  }
  dirs.sort((a, b) => a.name.localeCompare(b.name));
  files.sort((a, b) => a.name.localeCompare(b.name));
  return [...dirs, ...files];
}

/** Both KB folders as recursive Markdown file trees — the Git view's
 *  arborescence browser. Shows the user's actual folder layout (e.g. an
 *  imported `knowledge_base/`), not just a fixed `reference/` dir. */
export async function listKbTree(): Promise<{
  companyRoot: string;
  personalRoot: string;
  company: KbTreeNode[];
  personal: KbTreeNode[];
}> {
  ensureSchema();
  const paths = await resolveCompanyKbPaths();
  // Meeting-note files are rendered as meeting rows (from the DB), not as docs —
  // skip them so the tree doesn't double-list them. kb_notes holds each note's
  // abs_path; restrict to ids that are actual meetings.
  const skip = new Set(
    (
      initDb()
        .prepare(
          "SELECT abs_path FROM kb_notes WHERE id IN (SELECT id FROM meetings)",
        )
        .all() as Array<{ abs_path: string }>
    ).map((r) => path.resolve(r.abs_path)),
  );
  // Drift-proof fallback for `skip`: the first 8 id chars (hyphens stripped)
  // that `noteFileName` stamps onto every meeting note's filename. Sourced from
  // `meetings` directly (not the rebuildable index), so it stays correct even
  // when a move left `kb_notes.abs_path` stale — see walkKbDir.
  const meetingId8s = new Set(
    (initDb().prepare("SELECT id FROM meetings").all() as Array<{ id: string }>)
      .map((r) => r.id.replace(/-/g, "").slice(0, 8))
      .filter((s) => s.length === 8),
  );
  const company = await walkKbDir(
    paths.company,
    0,
    { n: 4000 },
    skip,
    meetingId8s,
  );
  return {
    // Section roots — so the UI can create files/folders at the top level.
    companyRoot: paths.company,
    personalRoot: paths.privateDir,
    // `perso/` lives inside the company folder but is surfaced as its own
    // section (PERSO), so drop it from the company tree to avoid duplication.
    company: company.filter((n) => n.name !== "perso"),
    personal: await walkKbDir(
      paths.privateDir,
      0,
      { n: 4000 },
      skip,
      meetingId8s,
    ),
  };
}

// --- Watcher --------------------------------------------------------------

let watchers: FSWatcher[] = [];
let debounceTimer: NodeJS.Timeout | null = null;
// Batched incremental work for the debounce window. A `null` entry (unknown
// filename from fs.watch) escalates the whole batch to a full rebuild.
let pendingFiles = new Map<string, "company" | "personal">();
let pendingFullRebuild = false;

function removeNoteFromIndex(absPath: string): void {
  initDb().prepare("DELETE FROM kb_notes WHERE abs_path = ?").run(absPath);
}

function scheduleReindex(repo?: "company" | "personal", absPath?: string): void {
  if (!repo || !absPath) pendingFullRebuild = true;
  else pendingFiles.set(absPath, repo);
  if (debounceTimer) return;
  debounceTimer = setTimeout(() => {
    debounceTimer = null;
    const batch = pendingFiles;
    const full = pendingFullRebuild;
    pendingFiles = new Map();
    pendingFullRebuild = false;
    if (full) {
      void rebuildKbIndex().catch(() => undefined);
      return;
    }
    void (async () => {
      for (const [abs, r] of batch) {
        if (existsSync(abs)) await reindexNoteFile(r, abs);
        else removeNoteFromIndex(abs); // deleted or renamed away
      }
      // reindexNoteFile broadcasts for indexed notes; broadcast once more to
      // cover deletions and id-less files (perso/Tasks.md) — the renderer
      // debounces, so the duplicate is absorbed.
      broadcast(KB_INDEX_INVALIDATED);
      broadcastTreeInvalidated();
    })().catch(() => undefined);
  }, 300);
}

/** Build the index once, then watch both repo roots recursively and re-index
 *  the changed files on any event (incl. git pulls bringing teammates' edits
 *  and notes filed outside `meetings/` — custom folders, perso root, Tasks.md).
 *  Safe to call when the KB isn't configured yet — it just indexes nothing and
 *  watches nothing. */
export async function startKbIndexWatcher(): Promise<void> {
  ensureSchema();
  await rebuildKbIndex().catch(() => undefined);
  stopKbIndexWatcher();
  const paths = await resolveCompanyKbPaths();
  const priv = paths.privateDir;
  const roots: Array<["company" | "personal", string]> = [
    ["company", paths.company],
    ["personal", priv],
  ];
  for (const [repo, root] of roots) {
    if (!existsSync(root)) continue;
    try {
      watchers.push(
        watch(root, { persistent: false, recursive: true }, (_ev, filename) => {
          if (!filename) return scheduleReindex(); // unknown path → full rebuild
          const rel = String(filename);
          const segs = rel.split(path.sep);
          // Ignore .git/.obsidian/.scribe churn and anything non-note.
          if (segs.some((s) => s.startsWith(".") || s === "node_modules")) return;
          if (!rel.endsWith(".md")) return;
          const abs = path.join(root, rel);
          // perso/ nests inside the company folder — those events belong to
          // the personal watcher, not this one.
          if (repo === "company" && (abs === priv || abs.startsWith(priv + path.sep)))
            return;
          scheduleReindex(repo, abs);
        }),
      );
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
