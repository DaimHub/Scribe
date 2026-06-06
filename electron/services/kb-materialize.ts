import { app } from "electron";
import { existsSync } from "node:fs";
import { copyFile, rm } from "node:fs/promises";
import path from "node:path";
import {
  getCalendarEventForMeeting,
  getMeeting,
  listMeetings,
  listSpeakers,
  listTagsForMeeting,
  listTasks,
} from "./db.js";
import { ensurePrivateKb, resolveCompanyKbPaths } from "./kb-git.js";
import { getNoteLocation, reindexNoteFile } from "./kb-index.js";
import {
  meetingNotePath,
  readNoteFile,
  writeNoteFile,
  type NoteActionItem,
  type NoteFrontMatter,
} from "./kb-store.js";
import { getKbMigrated, setKbMigrated } from "./settings.js";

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

interface MeetingSummaryShape {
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
  const prev = getNoteLocation(meetingId);
  if (!prev || !existsSync(prev.absPath)) return null;
  const m = getMeeting(meetingId);
  if (!m) return null;
  const visibility: "company" | "personal" =
    m.visibility === "company" ? "company" : "personal";
  if (visibility === "personal") await ensurePrivateKb();
  const paths = await resolveCompanyKbPaths();
  const repoDir = visibility === "company" ? paths.company : paths.privateDir;
  if (!existsSync(repoDir)) return null;
  let parsed;
  try {
    parsed = await readNoteFile(prev.absPath);
  } catch {
    return null;
  }
  // Overlay the managed fields a move/rename changes; keep the body + any keys
  // the user/import added. (The DB is the source of truth for title/visibility.)
  const fm: NoteFrontMatter = {
    ...parsed.frontMatter,
    id: m.id,
    title: m.title,
    visibility,
  };
  const abs = meetingNotePath(repoDir, fm, m.kb_folder ?? null);
  const moved = path.resolve(abs) !== path.resolve(prev.absPath);
  const changed = await writeNoteFile(abs, fm, parsed.body);
  if (changed || moved) await reindexNoteFile(visibility, abs);
  if (moved && existsSync(prev.absPath)) {
    await rm(prev.absPath).catch(() => undefined);
  }
  return abs;
}

/** Write a meeting's notes to its .md file (company/ or private/), refresh the
 *  index, and (unless commit === false) commit. Returns the file path, or null
 *  if the meeting has no shareable notes / the target repo isn't set up. */
export async function materializeMeeting(
  meetingId: string,
  opts: { force?: boolean } = {},
): Promise<string | null> {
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
  const abs = meetingNotePath(repoDir, built.fm, built.kbFolder);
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

/** Re-materialize every meeting (cheap: unchanged files are skipped). Used to
 *  reconcile the files after MCP edits (which write the DB) and to catch drift
 *  from edits made while the app was closed. */
export async function resyncAllMeetings(): Promise<void> {
  for (const m of listMeetings()) {
    await materializeMeeting(m.id).catch(() => undefined);
  }
}

async function backupDbOnce(): Promise<void> {
  const dataDir = path.join(app.getPath("userData"), "data");
  const dbPath = path.join(dataDir, "scribe.db");
  const bak = path.join(dataDir, "scribe.pre-kb-migration.bak");
  if (existsSync(dbPath) && !existsSync(bak)) {
    await copyFile(dbPath, bak).catch(() => undefined);
  }
}

/** One-time export of existing DB meetings to .md files (personal by default).
 *  Idempotent via the kb_migrated flag; backs up the DB first; one commit for
 *  the whole import. */
export async function migrateMeetingsToFiles(): Promise<{ migrated: number }> {
  if (await getKbMigrated()) return { migrated: 0 };
  await ensurePrivateKb();
  await backupDbOnce();
  let migrated = 0;
  for (const m of listMeetings()) {
    const abs = await materializeMeeting(m.id).catch(() => null);
    if (abs) migrated++;
  }
  await setKbMigrated(true);
  return { migrated };
}
