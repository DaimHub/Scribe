import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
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

export interface NoteActionItem {
  text: string;
  done?: boolean;
  /** Display name of the assignee, or null/absent if unassigned. */
  assignee?: string | null;
  /** 0 = none, 1 = low, 2 = medium, 3 = high. */
  priority?: number;
  /** ISO date (YYYY-MM-DD) or null/absent. */
  due?: string | null;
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

/** Absolute path of a note within a repo's meetings/ dir. */
export function meetingNotePath(repoDir: string, fm: NoteFrontMatter): string {
  return path.join(repoDir, "meetings", noteFileName(fm));
}

/** Serialize front-matter + body into a Markdown file string. */
export function serializeNote(fm: NoteFrontMatter, body: string): string {
  return matter.stringify(`\n${body.trim()}\n`, fm as Record<string, unknown>);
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
export async function scanMeetingNotes(repoDir: string): Promise<ParsedNote[]> {
  const dir = path.join(repoDir, "meetings");
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return [];
  }
  const out: ParsedNote[] = [];
  for (const name of names) {
    if (!name.endsWith(".md")) continue;
    const abs = path.join(dir, name);
    try {
      const st = await stat(abs);
      if (!st.isFile()) continue;
      const note = await readNoteFile(abs);
      if (note.frontMatter?.id) out.push(note);
    } catch {
      /* skip unreadable / malformed front-matter */
    }
  }
  return out;
}
