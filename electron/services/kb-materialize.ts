import { existsSync } from "node:fs";
import {
  appendFile,
  copyFile,
  readdir,
  rename,
  rm,
  rmdir,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import {
  getCalendarEventForMeeting,
  getMeeting,
  listMeetings,
  listSpeakers,
  listTagsForMeeting,
  listTasks,
} from "./db.js";
import { dbPath } from "./vault-paths.js";
import { ensurePrivateKb, resolveCompanyKbPaths } from "./kb-git.js";
import { getNoteLocation, reindexNoteFile } from "./kb-index.js";
import {
  isAgedDone,
  meetingNotePath,
  normalizeCompletedAt,
  readNoteFile,
  todayISO,
  writeNoteFile,
  type NoteActionItem,
  type NoteFrontMatter,
} from "./kb-store.js";
import {
  getKbCompanyPath,
  getKbMigrated,
  getNotesBackfilled,
  setKbMigrated,
  setNotesBackfilled,
} from "./settings.js";

/**
 * Materializer: project a meeting's notes from SQLite into its file-native
 * Markdown note (see docs/file-native-kb.md). The narrative notes (executive
 * summary, summary, sections, decisions, key points) become the file body;
 * structured fields (action items, tags, participants, calendar) go to YAML
 * front-matter. Transcript is intentionally excluded from the shared file.
 *
 * P2a is additive: this writes the .md alongside the existing DB columns and
 * keeps them in sync (migration + on note generation). The read-side flip to
 * files lands in P2b.
 */

export interface MeetingSummaryShape {
  executive_summary?: Array<{ topic: string; detail: string }>;
  full_summary?: string;
  sections?: Array<{ title: string; content: string }>;
  decisions?: string[];
  generated_at_ms?: number;
}

function safeJson<T>(s: string | null): T | null {
  if (!s) return null;
  try {
    return JSON.parse(s) as T;
  } catch {
    return null;
  }
}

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
  // Key points live in front-matter (key_points) — the Points clés tab reads
  // them structured — so they're not duplicated in the body.
  return parts.join("\n").trim();
}

/** DB-derived "managed" front-matter — fields the DB owns (title, visibility,
 *  participants, tags, calendar) that resync/generation overlay onto the file.
 *  EXCLUDES file-owned content (body, key_points, action_items, scratchpad,
 *  user_edited). Returns null if the meeting row is gone. */
function dbManagedFrontmatter(meetingId: string): {
  fm: NoteFrontMatter;
  repo: "company" | "personal";
  kbFolder: string | null;
  generatedBy: string | undefined;
} | null {
  const m = getMeeting(meetingId);
  if (!m) return null;
  const speakers = listSpeakers(meetingId);
  const participants = Array.from(
    new Set(
      speakers.map((s) => s.display_name).filter((n) => !isGenericSpeaker(n)),
    ),
  );
  const tags = listTagsForMeeting(meetingId).map((t) => t.name);
  const ev = getCalendarEventForMeeting(meetingId);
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
  return {
    fm,
    repo: visibility,
    kbFolder: m.kb_folder ?? null,
    generatedBy: pipeline?.notes ?? undefined,
  };
}

function buildNote(meetingId: string): {
  fm: NoteFrontMatter;
  body: string;
  repo: "company" | "personal";
  kbFolder: string | null;
} | null {
  const m = getMeeting(meetingId);
  if (!m) return null;
  const summary = safeJson<MeetingSummaryShape>(m.summary_json);
  const bullets = safeJson<string[]>(m.bullets_json) ?? [];
  const tasks = listTasks(meetingId);
  // Only materialize meetings that actually carry shareable notes — skip raw
  // recordings that were never processed.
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
  const ev = getCalendarEventForMeeting(meetingId);
  const pipeline = safeJson<{ notes?: string }>(m.pipeline_json);

  const actionItems: NoteActionItem[] = tasks.map((t) => ({
    text: t.text,
    done: t.done === 1,
    assignee: t.assignee_speaker_id
      ? (nameBySpeaker.get(t.assignee_speaker_id) ?? null)
      : null,
    priority: t.priority,
    due: t.due_at_ms
      ? new Date(t.due_at_ms).toISOString().slice(0, 10)
      : null,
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
    body: renderBody(summary),
    repo: visibility,
    kbFolder: m.kb_folder ?? null,
  };
}

/** Relocate a meeting's EXISTING note file to the path its current DB
 *  visibility/kb_folder imply, preserving the file body verbatim. Needed for
 *  *file-native* notes (e.g. an imported Meet/Gemini doc whose content lives in
 *  the .md, with no DB summary): buildNote() returns null for them, so
 *  materializeMeeting() can't rebuild them — but a visibility/folder/title
 *  change still has to MOVE/RENAME the .md. Mirrors the MCP's writeMeetingNote
 *  (rebuildBody:false): overlay the managed front-matter (title/visibility),
 *  keep the body + any unknown keys, write to the new path, drop the stale copy.
 *  Returns the new path, or null when there is no existing file to move. */
async function relocateExistingNote(meetingId: string): Promise<string | null> {
  if (!(await getKbCompanyPath())) return null;
  const prev = getNoteLocation(meetingId);
  if (!prev || !existsSync(prev.absPath)) return null;
  const managed = dbManagedFrontmatter(meetingId);
  if (!managed) return null;
  if (managed.repo === "personal") await ensurePrivateKb();
  const paths = await resolveCompanyKbPaths();
  const repoDir = managed.repo === "company" ? paths.company : paths.privateDir;
  if (!existsSync(repoDir)) return null;
  let parsed;
  try {
    parsed = await readNoteFile(prev.absPath);
  } catch {
    return null;
  }
  // Refresh the DB-managed front-matter (title/visibility/tags/participants/
  // calendar); keep the file-owned body + content keys (key_points/action_items/
  // scratchpad/user_edited/source + unknown keys).
  const fm: NoteFrontMatter = { ...parsed.frontMatter, ...managed.fm };
  const abs = meetingNotePath(
    repoDir,
    fm,
    managed.kbFolder,
    managed.repo === "personal" ? "" : "meetings",
  );
  const moved = path.resolve(abs) !== path.resolve(prev.absPath);
  const changed = await writeNoteFile(abs, fm, parsed.body);
  if (changed || moved) await reindexNoteFile(managed.repo, abs);
  if (moved && existsSync(prev.absPath)) {
    await rm(prev.absPath).catch(() => undefined);
  }
  return abs;
}

/** Refresh a meeting's `.md` note. DEFAULT (resync, metadata edits): relocate
 *  the existing file + refresh only DB-managed front-matter (title/visibility/
 *  tags/participants/calendar) — the file is the source of truth for body,
 *  key_points, action_items and scratchpad, so content is NEVER re-derived from
 *  the DB. Pass `fromDb: true` ONLY for the one-time migrate/backfill, which
 *  derives the note from the soon-retired DB columns (summary/bullets/tasks).
 *  Returns the file path, or null if there's nothing to write / no KB. */
export async function materializeMeeting(
  meetingId: string,
  opts: { force?: boolean; fromDb?: boolean } = {},
): Promise<string | null> {
  // No KB folder configured → never write notes (and never scaffold the hidden
  // <userData>/kb fallback). The renderer soft-gate normally prevents reaching
  // here; this is the backend guarantee that personal notes only live in <kb>/perso.
  if (!(await getKbCompanyPath())) return null;
  // File-native default: don't touch content. Just relocate + refresh managed
  // front-matter. This is what resync and metadata-change IPC handlers want;
  // re-deriving from the DB here would clobber file-edited action items /
  // scratchpad with stale rows.
  if (!opts.fromDb) return relocateExistingNote(meetingId);
  const built = buildNote(meetingId);
  // No DB-derived notes (raw recording, or a file-native imported doc). If a
  // note file already exists, still relocate it to match a visibility/folder
  // change; otherwise there's nothing to write.
  if (!built) return relocateExistingNote(meetingId);
  if (built.repo === "personal") await ensurePrivateKb();
  const paths = await resolveCompanyKbPaths();
  const repoDir = built.repo === "company" ? paths.company : paths.privateDir;
  if (!existsSync(repoDir)) return null;
  // Where the note currently lives (from the index), captured BEFORE reindex
  // repoints it — lets us clean up the stale copy after a visibility OR folder
  // change. It's the actual previous path, so it covers both cases uniformly.
  const prev = getNoteLocation(meetingId);
  const abs = meetingNotePath(
    repoDir,
    built.fm,
    built.kbFolder,
    built.repo === "personal" ? "" : "meetings",
  );
  // Preserve a note the user edited in-app: don't re-derive its body from the
  // DB on resync/MCP-edit. `force` (regeneration) overrides — buildNote omits
  // user_edited, so a forced rewrite clears the flag.
  if (!opts.force && existsSync(abs)) {
    try {
      if ((await readNoteFile(abs)).frontMatter?.user_edited) return abs;
    } catch {
      /* unreadable — fall through and rewrite */
    }
  }
  const changed = await writeNoteFile(abs, built.fm, built.body);
  if (changed) {
    await reindexNoteFile(built.repo, abs);
  }
  // If the note moved (visibility OR folder change), drop the stale copy at its
  // previous path. `prev` is the actual old location from the index, so this
  // covers a cross-repo move (Team↔Personal) and a within-repo folder move.
  if (
    prev &&
    path.resolve(prev.absPath) !== path.resolve(abs) &&
    existsSync(prev.absPath)
  ) {
    await rm(prev.absPath).catch(() => undefined);
  }
  return abs;
}

/** Write a freshly GENERATED note straight to its `.md` (the file-native write
 *  path — no DB summary/bullets/tasks). Body = rendered summary; key_points +
 *  action_items go to front-matter. Preserves an existing file's scratchpad +
 *  unknown keys, but clears `user_edited` (a regeneration intentionally replaces
 *  the note). Returns the path, or null if no KB / meeting gone. */
export async function writeGeneratedNote(
  meetingId: string,
  gen: {
    summary: MeetingSummaryShape;
    keyPoints: string[];
    actionItems: NoteActionItem[];
  },
): Promise<string | null> {
  if (!(await getKbCompanyPath())) return null;
  const managed = dbManagedFrontmatter(meetingId);
  if (!managed) return null;
  if (managed.repo === "personal") await ensurePrivateKb();
  const paths = await resolveCompanyKbPaths();
  const repoDir = managed.repo === "company" ? paths.company : paths.privateDir;
  if (!existsSync(repoDir)) return null;
  const prev = getNoteLocation(meetingId);
  // Carry over scratchpad + any user-added keys from an existing file.
  let existing: NoteFrontMatter | null = null;
  if (prev && existsSync(prev.absPath)) {
    try {
      existing = (await readNoteFile(prev.absPath)).frontMatter;
    } catch {
      /* unreadable — overwrite */
    }
  }
  const fm: NoteFrontMatter = {
    ...(existing ?? {}),
    ...managed.fm,
    key_points: gen.keyPoints.length ? gen.keyPoints : undefined,
    action_items: gen.actionItems.length ? gen.actionItems : undefined,
    source: {
      transcript_shared: false,
      generated_by: managed.generatedBy,
      generated_at: gen.summary.generated_at_ms
        ? new Date(gen.summary.generated_at_ms).toISOString()
        : undefined,
    },
  };
  delete fm.user_edited; // regeneration unfreezes
  const abs = meetingNotePath(
    repoDir,
    fm,
    managed.kbFolder,
    managed.repo === "personal" ? "" : "meetings",
  );
  const changed = await writeNoteFile(abs, fm, renderBody(gen.summary));
  if (changed) await reindexNoteFile(managed.repo, abs);
  if (
    prev &&
    path.resolve(prev.absPath) !== path.resolve(abs) &&
    existsSync(prev.absPath)
  ) {
    await rm(prev.absPath).catch(() => undefined);
  }
  return abs;
}

/** Save a user's in-app edit of a note's Markdown body: write the file, flag
 *  it user_edited (so resync won't clobber it), reindex, and commit. Returns
 *  false if the meeting has no note file. */
export async function setNoteBody(
  meetingId: string,
  body: string,
): Promise<boolean> {
  const loc = getNoteLocation(meetingId);
  if (!loc) return false;
  let fm: NoteFrontMatter;
  try {
    fm = (await readNoteFile(loc.absPath)).frontMatter;
  } catch {
    return false;
  }
  fm.user_edited = true;
  const changed = await writeNoteFile(loc.absPath, fm, body);
  if (changed) {
    await reindexNoteFile(loc.repo, loc.absPath);
  }
  return changed;
}

/** Read a meeting's existing note, or synthesize a minimal one from DB-managed
 *  front-matter when none exists yet (so a user can edit tasks/scratchpad before
 *  the note is generated). Returns null if no KB / meeting gone. */
async function readOrInitMeetingNote(meetingId: string): Promise<{
  absPath: string;
  repo: "company" | "personal";
  fm: NoteFrontMatter;
  body: string;
} | null> {
  if (!(await getKbCompanyPath())) return null;
  const loc = getNoteLocation(meetingId);
  if (loc && existsSync(loc.absPath)) {
    try {
      const parsed = await readNoteFile(loc.absPath);
      return {
        absPath: loc.absPath,
        repo: loc.repo,
        fm: parsed.frontMatter,
        body: parsed.body,
      };
    } catch {
      /* unreadable — re-init below */
    }
  }
  const managed = dbManagedFrontmatter(meetingId);
  if (!managed) return null;
  if (managed.repo === "personal") await ensurePrivateKb();
  const paths = await resolveCompanyKbPaths();
  const repoDir = managed.repo === "company" ? paths.company : paths.privateDir;
  if (!existsSync(repoDir)) return null;
  const absPath = meetingNotePath(
    repoDir,
    managed.fm,
    managed.kbFolder,
    managed.repo === "personal" ? "" : "meetings",
  );
  return { absPath, repo: managed.repo, fm: { ...managed.fm }, body: "" };
}

/** Mutate a meeting note's `action_items` front-matter (the file-native task
 *  store). Creates the note if missing. Returns false if no KB / meeting gone. */
export async function updateActionItems(
  meetingId: string,
  mutate: (items: NoteActionItem[]) => NoteActionItem[],
): Promise<boolean> {
  const note = await readOrInitMeetingNote(meetingId);
  if (!note) return false;
  const current = Array.isArray(note.fm.action_items)
    ? note.fm.action_items
    : [];
  const next = mutate(current.map((i) => ({ ...i })));
  const fm: NoteFrontMatter = {
    ...note.fm,
    action_items: next.length ? next : undefined,
  };
  const changed = await writeNoteFile(note.absPath, fm, note.body);
  if (changed) await reindexNoteFile(note.repo, note.absPath);
  return changed;
}

/** Save a meeting's scratchpad into its note front-matter (file-native). */
export async function updateNoteScratchpad(
  meetingId: string,
  text: string,
): Promise<boolean> {
  const note = await readOrInitMeetingNote(meetingId);
  if (!note) return false;
  const fm: NoteFrontMatter = {
    ...note.fm,
    scratchpad: text.trim() ? text : undefined,
  };
  const changed = await writeNoteFile(note.absPath, fm, note.body);
  if (changed) await reindexNoteFile(note.repo, note.absPath);
  return changed;
}

/** Sentinel id for the loose personal-tasks note (`<perso>/Tasks.md`). */
export const PERSONAL_TASKS_ID = "personal-tasks";

/** Mutate the personal-tasks list (loose todos with no meeting). Stored as a
 *  sentinel note `<perso>/Tasks.md` so the index + global Tasks view pick it up
 *  like any meeting note. */
export async function updatePersonalTasks(
  mutate: (items: NoteActionItem[]) => NoteActionItem[],
): Promise<boolean> {
  const companyPath = await getKbCompanyPath();
  if (!companyPath) return false;
  await ensurePrivateKb();
  const paths = await resolveCompanyKbPaths();
  const abs = path.join(paths.privateDir, "Tasks.md");
  let fm: NoteFrontMatter = {
    id: PERSONAL_TASKS_ID,
    title: "Tasks",
    visibility: "personal",
  };
  let items: NoteActionItem[] = [];
  if (existsSync(abs)) {
    try {
      const parsed = await readNoteFile(abs);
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
  const changed = await writeNoteFile(abs, out, "");
  if (changed) await reindexNoteFile("personal", abs);
  return changed;
}

/** Move aged done personal tasks (isAgedDone: done for >14 days, or done with
 *  no completion stamp) from `<perso>/Tasks.md` into `<perso>/Tasks-archive.md`
 *  as plain `- [x] text (date)` body lines. The archive is a dumb graveyard:
 *  no front-matter id, so the note scanner never indexes it as a meeting.
 *  ONLY invoked by the explicit in-app button — never automatically (KB rule:
 *  no unattended writes). Meeting action items are never moved, only hidden.
 *  Append-before-remove: a crash between the two writes can duplicate a
 *  graveyard line but never lose a task. */
export async function archiveDonePersonalTasks(): Promise<{
  archived: number;
}> {
  const companyPath = await getKbCompanyPath();
  if (!companyPath) return { archived: 0 };
  await ensurePrivateKb();
  const paths = await resolveCompanyKbPaths();
  const tasksAbs = path.join(paths.privateDir, "Tasks.md");
  if (!existsSync(tasksAbs)) return { archived: 0 };

  let items: NoteActionItem[] = [];
  try {
    const parsed = await readNoteFile(tasksAbs);
    if (Array.isArray(parsed.frontMatter.action_items))
      items = parsed.frontMatter.action_items;
  } catch {
    return { archived: 0 };
  }
  const today = todayISO();
  const eligible = items.filter((i) => isAgedDone(i, today));
  if (eligible.length === 0) return { archived: 0 };

  const archiveAbs = path.join(paths.privateDir, "Tasks-archive.md");
  if (!existsSync(archiveAbs))
    await writeFile(archiveAbs, "# Tasks archive\n\n", "utf8");
  const lines = eligible
    .map((i) => {
      // Normalized so a hand-written unquoted YAML date (a JS Date here)
      // doesn't smear its full toString into the graveyard line.
      const stamp = normalizeCompletedAt(i.completed_at);
      return `- [x] ${i.text}${stamp ? ` (${stamp})` : ""}\n`;
    })
    .join("");
  await appendFile(archiveAbs, lines, "utf8");

  // Remove ONLY what was appended above, by value: updatePersonalTasks
  // re-reads the file, and a concurrent writer (MCP) may have aged another
  // item in the meantime — a bare isAgedDone filter would drop it without it
  // ever reaching the archive.
  const itemKey = (i: NoteActionItem) =>
    JSON.stringify([i.text, i.completed_at ?? null, i.due ?? null]);
  const appended = new Map<string, number>();
  for (const i of eligible)
    appended.set(itemKey(i), (appended.get(itemKey(i)) ?? 0) + 1);
  await updatePersonalTasks((cur) =>
    cur.filter((i) => {
      const k = itemKey(i);
      const n = appended.get(k) ?? 0;
      if (n > 0 && isAgedDone(i, today)) {
        appended.set(k, n - 1);
        return false;
      }
      return true;
    }),
  );
  return { archived: eligible.length };
}

/** One-time: backfill existing DB note content into the `.md` files BEFORE the
 *  DB note columns/tables are retired — materializes summary/bullets/action
 *  items (preserving hand-edited bodies via the user_edited guard) and copies
 *  the old DB-only scratchpad into front-matter. Also materializes any meetings
 *  never yet written to a file. Idempotent via the kb_notes_backfilled flag. */
export async function backfillAllNotesToFiles(): Promise<void> {
  if (await getNotesBackfilled()) return;
  if (!(await getKbCompanyPath())) return; // no KB yet — defer until one is set
  await backupDbOnce();
  for (const m of listMeetings()) {
    await materializeMeeting(m.id, { fromDb: true }).catch(() => undefined);
    if (m.scratchpad && m.scratchpad.trim()) {
      await updateNoteScratchpad(m.id, m.scratchpad).catch(() => undefined);
    }
  }
  await setNotesBackfilled(true);
}

/** Re-materialize every meeting (cheap: unchanged files are skipped). Used to
 *  reconcile the files after MCP edits (which write the DB) and to catch drift
 *  from edits made while the app was closed. */
export async function resyncAllMeetings(): Promise<void> {
  for (const m of listMeetings()) {
    await materializeMeeting(m.id).catch(() => undefined);
  }
}

/** One-time: loose personal notes used to live in `perso/meetings/`; they now
 *  file at the perso root (matching how the sidebar renders them). Move existing
 *  files by rename (preserves exact content + any hand edits, unlike a DB
 *  re-derive), reindex, and drop the empty container. Idempotent. Notes filed
 *  into real subfolders (a `kb_folder`) are untouched. */
export async function flattenPersoMeetings(): Promise<void> {
  const companyPath = await getKbCompanyPath();
  if (!companyPath) return;
  const oldDir = path.join(companyPath, "perso", "meetings");
  if (!existsSync(oldDir)) return;
  const persoRoot = path.join(companyPath, "perso");
  for (const name of await readdir(oldDir).catch(() => [] as string[])) {
    if (!name.endsWith(".md")) continue;
    const to = path.join(persoRoot, name);
    if (existsSync(to)) continue; // already moved
    await rename(path.join(oldDir, name), to).catch(() => undefined);
    await reindexNoteFile("personal", to).catch(() => undefined);
  }
  await rmdir(oldDir).catch(() => undefined); // removed only if now empty
}

async function backupDbOnce(): Promise<void> {
  // Safety copy of the LIVE DB before the one-time destructive backfill. After
  // the vault relocation the live DB is <kb>/.scribe/scribe.db (dbPath()), NOT
  // the legacy <userData>/data/scribe.db — relocateToVaultOnceSync renamed that
  // away, so the old hardcoded path no longer existed and the backup was being
  // silently skipped, leaving the backfill with no safety net. Co-locate the
  // .bak with whichever DB is live, and let a copy failure propagate: both
  // callers gate their one-time flag on completing, so a failed backup re-defers
  // the destructive pass next launch instead of running it unprotected.
  const src = dbPath();
  if (!existsSync(src)) return; // fresh install — no data to back up
  const bak = path.join(path.dirname(src), "scribe.pre-kb-migration.bak");
  if (existsSync(bak)) return; // already backed up once
  await copyFile(src, bak);
}

/** One-time export of existing DB meetings to .md files (personal by default).
 *  Idempotent via the kb_migrated flag; backs up the DB first; one commit for
 *  the whole import. */
export async function migrateMeetingsToFiles(): Promise<{ migrated: number }> {
  if (await getKbMigrated()) return { migrated: 0 };
  // No KB folder yet → defer this one-time export until one is chosen. Don't set
  // the migrated flag, so it re-runs after the user picks a KB.
  if (!(await getKbCompanyPath())) return { migrated: 0 };
  await ensurePrivateKb();
  await backupDbOnce();
  let migrated = 0;
  for (const m of listMeetings()) {
    const abs = await materializeMeeting(m.id, { fromDb: true }).catch(
      () => null,
    );
    if (abs) migrated++;
  }
  await setKbMigrated(true);
  return { migrated };
}
