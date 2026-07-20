import matter from "gray-matter";
import { existsSync } from "node:fs";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { broadcastTreeInvalidated } from "./broadcast.js";
import { setMeetingFolder } from "./db.js";
import { resolveCompanyKbPaths } from "./kb-git.js";
import { notesUnderPath, rebuildKbIndex } from "./kb-index.js";

/**
 * In-app file/folder management for the knowledge base. Every operation is
 * confined to the configured KB roots (the company folder + its gitignored
 * perso/ subfolder) — a path-traversal guard rejects anything outside. These
 * are plain filesystem writes (no git): the user's own tooling versions the
 * company repo, and perso/ is gitignored. Each mutation broadcasts
 * tree:invalidated so the sidebar tree, the Git view, and any open doc refetch.
 */

export interface KbFile {
  /** Absolute path on disk. */
  path: string;
  /** File name without the .md extension (display title). */
  name: string;
  /** Raw file content incl. YAML front-matter — what the editor edits. */
  content: string;
  /** Markdown body with the front-matter stripped — what we render. */
  body: string;
  /** Parsed front-matter (shown as properties); {} when there is none. */
  frontMatter: Record<string, unknown>;
  /** Folder segments from the KB root to the file's parent (breadcrumb). */
  breadcrumb: string[];
}

/** Resolve `target` and verify it sits inside a KB root; null if outside (or
 *  the roots aren't configured). Guards against `..` traversal. */
export async function resolveInsideKb(target: string): Promise<string | null> {
  if (!target) return null;
  const paths = await resolveCompanyKbPaths();
  const abs = path.resolve(target);
  for (const root of [
    path.resolve(paths.company),
    path.resolve(paths.privateDir),
  ]) {
    if (abs === root || abs.startsWith(root + path.sep)) return abs;
  }
  return null;
}

/** Reject names that would escape the folder or create hidden/odd entries. */
function sanitizeName(name: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return null;
  if (trimmed.includes("/") || trimmed.includes("\\")) return null;
  if (trimmed === "." || trimmed === ".." || trimmed.startsWith(".")) return null;
  return trimmed;
}

function withMdExt(name: string): string {
  return /\.(md|markdown)$/i.test(name) ? name : `${name}.md`;
}

function stripMdExt(name: string): string {
  return name.replace(/\.(md|markdown)$/i, "");
}

/** Read a KB Markdown file's raw content. Null if outside the KB or missing. */
export async function readKbFile(target: string): Promise<KbFile | null> {
  const abs = await resolveInsideKb(target);
  if (!abs || !existsSync(abs)) return null;
  try {
    const content = await readFile(abs, "utf8");
    let body = content;
    let frontMatter: Record<string, unknown> = {};
    try {
      const parsed = matter(content);
      body = parsed.content.trim();
      frontMatter = (parsed.data ?? {}) as Record<string, unknown>;
    } catch {
      /* malformed front-matter — render the raw content instead */
    }
    const paths = await resolveCompanyKbPaths();
    const root = [paths.company, paths.privateDir]
      .map((r) => path.resolve(r))
      .find((r) => abs === r || abs.startsWith(r + path.sep));
    const rel = root ? path.relative(root, abs) : path.basename(abs);
    const breadcrumb = rel.split(path.sep).slice(0, -1);
    return {
      path: abs,
      name: stripMdExt(path.basename(abs)),
      content,
      body,
      frontMatter,
      breadcrumb,
    };
  } catch {
    return null;
  }
}

/** Write (create or overwrite) a KB Markdown file. */
export async function writeKbFile(
  target: string,
  content: string,
): Promise<boolean> {
  const abs = await resolveInsideKb(target);
  if (!abs) return false;
  await mkdir(path.dirname(abs), { recursive: true });
  await writeFile(abs, content, "utf8");
  broadcastTreeInvalidated();
  return true;
}

/** Create a subfolder under `parent`. Returns its absolute path, or null. */
export async function createKbFolder(
  parent: string,
  name: string,
): Promise<string | null> {
  const parentAbs = await resolveInsideKb(parent);
  const safe = sanitizeName(name);
  if (!parentAbs || !safe) return null;
  const abs = path.join(parentAbs, safe);
  await mkdir(abs, { recursive: true });
  broadcastTreeInvalidated();
  return abs;
}

/** Create a new Markdown note under `parent` (seeded with an H1). Returns its
 *  absolute path, or null if invalid / the file already exists. */
export async function createKbFile(
  parent: string,
  name: string,
): Promise<string | null> {
  const parentAbs = await resolveInsideKb(parent);
  const safe = sanitizeName(name);
  if (!parentAbs || !safe) return null;
  const fileName = withMdExt(safe);
  const abs = path.join(parentAbs, fileName);
  if (existsSync(abs)) return null; // never clobber an existing note
  await mkdir(parentAbs, { recursive: true });
  await writeFile(abs, `# ${stripMdExt(fileName)}\n`, "utf8");
  broadcastTreeInvalidated();
  return abs;
}

/** Rename a file or folder in place. Returns the new absolute path, or null. */
export async function renameKbEntry(
  target: string,
  newName: string,
): Promise<string | null> {
  const abs = await resolveInsideKb(target);
  const safe = sanitizeName(newName);
  if (!abs || !safe || !existsSync(abs)) return null;
  // Keep a note's .md extension if the user didn't type an extension.
  let finalName = safe;
  const st = await stat(abs);
  if (st.isFile() && /\.(md|markdown)$/i.test(abs) && !/\.[^.]+$/.test(safe)) {
    finalName = withMdExt(safe);
  }
  const dest = path.join(path.dirname(abs), finalName);
  if (path.resolve(dest) === abs) return abs;
  if (existsSync(dest)) return null;
  await rename(abs, dest);
  broadcastTreeInvalidated();
  return dest;
}

/** Inverse of `meetingNotePath`: maps a note's absolute path back to the
 *  (visibility, kbFolder) it implies. Tests `privateDir` FIRST because perso/
 *  nests under the company root, so the company prefix would match it too. */
async function locateForPath(
  abs: string,
): Promise<{ visibility: "company" | "personal"; kbFolder: string | null } | null> {
  const paths = await resolveCompanyKbPaths();
  const priv = path.resolve(paths.privateDir);
  const comp = path.resolve(paths.company);
  const a = path.resolve(abs);
  let visibility: "company" | "personal";
  let root: string;
  if (a === priv || a.startsWith(priv + path.sep)) {
    visibility = "personal";
    root = priv;
  } else if (a === comp || a.startsWith(comp + path.sep)) {
    visibility = "company";
    root = comp;
  } else {
    return null;
  }
  // kbFolder is the note's parent dir relative to the repo root; the default
  // "meetings/" dir maps back to null (a "loose" meeting).
  const rel = path.relative(root, path.dirname(a));
  const kbFolder = !rel || rel === "meetings" ? null : rel;
  return { visibility, kbFolder };
}

/** After a file/folder is moved on disk, re-file any meeting notes that lived
 *  under it so their DB visibility/kb_folder match the new location. The .md
 *  files are already physically moved by the rename, so we only fix the DB rows
 *  + rebuild the index — we never re-derive note content (which would clobber a
 *  teammate's pulled edits). The stale `visibility` in each file's front-matter
 *  self-heals on the next materialize. No-op when no meeting notes were under
 *  the moved path (plain reference docs). */
async function refileMeetingsForMove(
  oldAbs: string,
  newAbs: string,
): Promise<void> {
  const affected = notesUnderPath(oldAbs);
  if (affected.length === 0) return;
  for (const note of affected) {
    const rel = path.relative(oldAbs, note.absPath); // "" when oldAbs is the file itself
    const newFileAbs = rel ? path.join(newAbs, rel) : newAbs;
    const loc = await locateForPath(newFileAbs);
    if (!loc) continue;
    setMeetingFolder(note.id, loc.visibility, loc.kbFolder);
  }
  await rebuildKbIndex();
}

/** Move a file or folder into `destDir` (another KB folder, possibly in the
 *  other section). Returns the new absolute path, or null if invalid (outside
 *  the KB, missing, not a directory, into itself/a descendant, or a name clash
 *  at the destination). Cross-section moves re-file any meeting notes inside. */
export async function moveKbEntry(
  target: string,
  destDir: string,
): Promise<string | null> {
  const abs = await resolveInsideKb(target);
  const destAbs = await resolveInsideKb(destDir);
  if (!abs || !destAbs || !existsSync(abs) || !existsSync(destAbs)) return null;
  // Destination must be a directory.
  if (!(await stat(destAbs)).isDirectory()) return null;
  // No-op: already in this folder.
  if (path.dirname(abs) === destAbs) return abs;
  // Refuse moving a folder into itself or a descendant. The sep boundary keeps
  // "/a/foo" from being treated as inside "/a/foobar".
  if (destAbs === abs || destAbs.startsWith(abs + path.sep)) return null;
  const dest = path.join(destAbs, path.basename(abs));
  if (existsSync(dest)) return null; // never clobber an existing entry
  await rename(abs, dest);
  await refileMeetingsForMove(abs, dest);
  broadcastTreeInvalidated();
  return dest;
}

/** Delete a file or folder (recursive). Refuses to delete a KB root itself. */
export async function deleteKbEntry(target: string): Promise<boolean> {
  const abs = await resolveInsideKb(target);
  if (!abs || !existsSync(abs)) return false;
  const paths = await resolveCompanyKbPaths();
  if (
    abs === path.resolve(paths.company) ||
    abs === path.resolve(paths.privateDir)
  ) {
    return false;
  }
  await rm(abs, { recursive: true, force: true });
  broadcastTreeInvalidated();
  return true;
}
