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
