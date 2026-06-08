import { app } from "electron";
import { existsSync } from "node:fs";
import { appendFile, mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { simpleGit, type SimpleGit } from "simple-git";
import { getKbCompanyPath, setKbCompanyPath } from "./settings.js";
import { reopenDb } from "./db.js";

/**
 * Company knowledge base backed by a git repo.
 *
 * Layout (under the user's KB root = `kb_filesystem_path`):
 *
 *   <root>/                 ← the notes agent reads THIS (unchanged plumbing)
 *   ├── company/            ← git working tree, synced with the remote
 *   │   └── .git            ← tiny gitlink FILE → the separate git dir
 *   └── private/            ← local only, never tracked, never pushed
 *
 * The heavy git object store lives OUTSIDE the agent's view, in
 * `<userData>/kb-git/company.git`, via `git clone --separate-git-dir`. That
 * keeps `company/` clean — a Glob/Grep by the agent doesn't trip over
 * thousands of git internals — while the working tree stays a normal folder.
 *
 * Scribe is the SOLE git writer: a single in-process lock serializes every
 * git invocation (startup pull, periodic pull, pre-generation pull, manual
 * sync, IPC), because two git processes touching one index corrupt it. Auth
 * is delegated to the system git + the OS credential helper / SSH agent — no
 * tokens are stored by Scribe.
 */

export interface CompanyKbPaths {
  /** KB root the notes agent reads (kb_filesystem_path, or a managed default). */
  root: string;
  /** Git working tree, synced with the remote. */
  company: string;
  /** Local-only section, never version-controlled. */
  privateDir: string;
  /** Separate git metadata dir, kept outside the agent's view. */
  gitDir: string;
}

/** Dedicated, app-managed KB root. Deliberately NOT the user's
 *  kb_filesystem_path: that may point at an existing git repo (e.g. an
 *  Obsidian vault), and nesting our company/ + private/ repos inside another
 *  repo corrupts commit routing (commits land in the parent repo). */
function defaultRoot(): string {
  return path.join(app.getPath("userData"), "kb");
}

export async function resolveCompanyKbPaths(): Promise<CompanyKbPaths> {
  const root = defaultRoot();
  // Company KB = the user-managed folder when set (their own git clone /
  // synced folder / Obsidian vault); else a local app-managed folder so
  // personal-only setups still work without a shared repo.
  const companyPath = await getKbCompanyPath();
  const company = companyPath || path.join(root, "company");
  // Personal section = a `perso/` subfolder INSIDE the company folder, kept out
  // of git (.gitignore) so it's never pushed to the team remote. Falls back to
  // a standalone app-managed folder when no company folder is configured.
  const privateDir = companyPath
    ? path.join(companyPath, "perso")
    : path.join(root, "private");
  return {
    root,
    company,
    privateDir,
    gitDir: path.join(app.getPath("userData"), "kb-git", "company.git"),
  };
}

/** Ensure the company repo ignores `perso/` so personal notes living inside the
 *  KB folder are never committed/pushed to the team remote. Idempotent, and a
 *  plain file write (not a git op) — safe under the git-write lock. */
async function ensurePersoIgnored(companyDir: string): Promise<void> {
  const gi = path.join(companyDir, ".gitignore");
  let content = "";
  try {
    content = await readFile(gi, "utf8");
  } catch {
    /* no .gitignore yet — appendFile creates it */
  }
  if (/^\s*\/?perso\/?\s*$/m.test(content)) return; // already ignored
  const prefix = content && !content.endsWith("\n") ? "\n" : "";
  await appendFile(
    gi,
    `${prefix}\n# Scribe — notes perso (jamais poussées sur le dépôt d'équipe)\nperso/\n`,
  ).catch(() => undefined);
}

/** Ensure the company repo ignores `.scribe/` — the local vault (SQLite DB +
 *  recorded audio) co-located with the KB so app instances share it, but never
 *  committed/pushed. Idempotent; a plain file write (safe under the git lock). */
async function ensureScribeIgnored(companyDir: string): Promise<void> {
  const gi = path.join(companyDir, ".gitignore");
  let content = "";
  try {
    content = await readFile(gi, "utf8");
  } catch {
    /* no .gitignore yet — appendFile creates it */
  }
  if (/^\s*\/?\.scribe\/?\s*$/m.test(content)) return; // already ignored
  const prefix = content && !content.endsWith("\n") ? "\n" : "";
  await appendFile(
    gi,
    `${prefix}\n# Scribe — base de données + audio locaux (jamais poussés)\n.scribe/\n`,
  ).catch(() => undefined);
}

// --- Git op serialization (read-only ops: status + log) -------------------

let lock: Promise<unknown> = Promise.resolve();

/** Serialize a git operation behind any in-flight one. Failures don't break
 *  the chain — the next op still runs. */
function withLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = lock.then(fn, fn);
  lock = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

function gitFor(cwd: string): SimpleGit {
  return simpleGit({
    baseDir: cwd,
    binary: "git",
    maxConcurrentProcesses: 1,
    // Kill a stalled git (e.g. a hung network fetch) after 20s of silence so
    // a background pull can't wedge the lock forever.
    timeout: { block: 20_000 },
  });
}

// --- Status ---------------------------------------------------------------

export interface CompanyKbStatus {
  configured: boolean;
  /** The configured folder is a git repo (read-only — we never write git). */
  cloned: boolean;
  root: string;
  /** User-managed company KB folder path (or null). */
  companyPath: string | null;
  branch: string | null;
  ahead: number;
  behind: number;
  dirty: boolean;
  conflicted: string[];
  lastPullMs: number | null;
  lastError: string | null;
}

/** Compute status. Assumes it runs inside the lock (or where no git op is in
 *  flight) — it shells out to `git status`. */
async function computeStatus(): Promise<CompanyKbStatus> {
  const companyPath = await getKbCompanyPath();
  const paths = await resolveCompanyKbPaths();
  // "cloned" now means: the configured folder is a git repo. We read its
  // status/log read-only and NEVER clone/commit/push it (user-managed).
  const isRepo = !!companyPath && existsSync(path.join(paths.company, ".git"));
  const status: CompanyKbStatus = {
    configured: !!companyPath,
    cloned: isRepo,
    root: paths.root,
    companyPath,
    branch: null,
    ahead: 0,
    behind: 0,
    dirty: false,
    conflicted: [],
    lastPullMs: null,
    lastError: null,
  };
  if (!isRepo) return status;
  try {
    const st = await gitFor(paths.company).status();
    status.branch = st.current ?? null;
    status.ahead = st.ahead;
    status.behind = st.behind;
    status.dirty = !st.isClean();
    status.conflicted = st.conflicted;
  } catch (e) {
    status.lastError = e instanceof Error ? e.message : String(e);
  }
  return status;
}

export function getCompanyKbStatus(): Promise<CompanyKbStatus> {
  return withLock(computeStatus);
}

export interface KbCommit extends NoteCommit {
  repo: "company" | "personal";
}

/** Recent commits across both KB repos, newest first — the Git view's activity
 *  feed. */
export function recentKbActivity(limit = 25): Promise<KbCommit[]> {
  return withLock(async () => {
    const paths = await resolveCompanyKbPaths();
    const all: KbCommit[] = [];
    for (const repo of ["company", "personal"] as const) {
      const dir = repo === "company" ? paths.company : paths.privateDir;
      // Only a folder with its OWN .git — perso/ lives inside the company repo
      // (gitignored, no .git of its own) and must not echo the company's log.
      if (!existsSync(path.join(dir, ".git"))) continue;
      const git = gitFor(dir);
      try {
        const out = await git.raw([
          "log",
          `-${limit}`,
          "--format=%H%x1f%at%x1f%an%x1f%s",
        ]);
        for (const line of out.split("\n")) {
          if (!line.trim()) continue;
          const [hash, at, author, message] = line.split("\x1f");
          all.push({ repo, hash, date_ms: Number(at) * 1000, author, message });
        }
      } catch {
        /* empty repo / no commits */
      }
    }
    all.sort((a, b) => b.date_ms - a.date_ms);
    return all.slice(0, limit);
  });
}

// --- Source control: explicit, guard-railed writes ------------------------
//
// The app may COMMIT / PUSH / PULL the company repo, but ONLY on an explicit
// user action and NEVER automatically. Hard rules carried over from the
// data-loss postmortem (an auto `git add -A` + push once committed an empty
// tree):
//   • never `git add -A` / `git add .` — stage only the exact paths passed in;
//   • never commit an empty path set or an empty message;
//   • operate only on the company repo; perso/ is gitignored AND filtered here
//     so a personal note can never be staged/pushed;
//   • push/pull are explicit; pull merges (never auto-rebase) and surfaces
//     conflicts rather than resolving them.
// Auth is delegated to the system git credential helper / SSH agent.

/** A repo-relative path that must never be staged — perso/ notes are
 *  local-only. Defensive: perso/ is already gitignored. */
function isPersoPath(rel: string): boolean {
  const p = rel.replace(/\\/g, "/");
  return p === "perso" || p.startsWith("perso/");
}

export interface KbChange {
  /** Path relative to the company repo root (forward slashes, as git reports). */
  path: string;
  /** Absolute path on disk. */
  absPath: string;
  status:
    | "modified"
    | "added"
    | "deleted"
    | "renamed"
    | "untracked"
    | "conflicted";
  /** Whether the change is staged in the index. */
  staged: boolean;
}

/** Uncommitted changes in the company repo, for the source-control panel.
 *  perso/ never appears (gitignored). Empty when there's no company git repo. */
export function listKbChanges(): Promise<KbChange[]> {
  return withLock(async () => {
    const paths = await resolveCompanyKbPaths();
    if (!existsSync(path.join(paths.company, ".git"))) return [];
    const st = await gitFor(paths.company).status();
    const conflicted = new Set(st.conflicted);
    const changes: KbChange[] = [];
    for (const f of st.files) {
      const rel = f.path;
      if (isPersoPath(rel)) continue;
      let status: KbChange["status"];
      if (conflicted.has(rel)) status = "conflicted";
      else if (f.index === "?" && f.working_dir === "?") status = "untracked";
      else {
        const code =
          f.index !== " " && f.index !== "?" ? f.index : f.working_dir;
        status =
          code === "A"
            ? "added"
            : code === "D"
              ? "deleted"
              : code === "R"
                ? "renamed"
                : "modified";
      }
      const staged = f.index !== " " && f.index !== "?";
      changes.push({
        path: rel,
        absPath: path.join(paths.company, rel),
        status,
        staged,
      });
    }
    changes.sort((a, b) => a.path.localeCompare(b.path));
    return changes;
  });
}

export interface KbDiff {
  /** Untracked file → `text` is its full content (render as all-added). */
  untracked: boolean;
  /** Unified diff vs HEAD (tracked) or the full file content (untracked). */
  text: string;
}

/** Diff of a single changed file vs HEAD (staged + unstaged), for the review
 *  pane. Untracked files have no HEAD/index entry, so their full content is
 *  returned to render as all-added. */
export function kbFileDiff(relPath: string): Promise<KbDiff> {
  return withLock(async () => {
    const paths = await resolveCompanyKbPaths();
    if (!relPath || isPersoPath(relPath)) return { untracked: false, text: "" };
    if (!existsSync(path.join(paths.company, ".git")))
      return { untracked: false, text: "" };
    const git = gitFor(paths.company);
    const st = await git.status();
    if (st.not_added.includes(relPath)) {
      const text = await readFile(
        path.join(paths.company, relPath),
        "utf8",
      ).catch(() => "");
      return { untracked: true, text };
    }
    const text = await git.diff(["HEAD", "--", relPath]).catch(() => "");
    return { untracked: false, text };
  });
}

export interface KbWriteResult {
  ok: boolean;
  /** Stable error code for the UI: "not-a-repo" | "no-files" | "no-message" |
   *  "conflict" | "git" (with `message` for detail). */
  error?: string;
  message?: string;
  /** For pull: files left with merge conflicts (caller surfaces them). */
  conflicted?: string[];
}

/** Stage exactly `relPaths` (NEVER `-A`) and commit them with `message`.
 *  Refuses empty path sets, empty messages, and perso/ paths. */
export function commitKbChanges(
  relPaths: string[],
  message: string,
): Promise<KbWriteResult> {
  return withLock(async () => {
    const paths = await resolveCompanyKbPaths();
    if (!existsSync(path.join(paths.company, ".git")))
      return { ok: false, error: "not-a-repo" };
    const msg = message.trim();
    const files = relPaths
      .map((p) => p.trim())
      .filter(Boolean)
      .filter((p) => !isPersoPath(p));
    if (files.length === 0) return { ok: false, error: "no-files" };
    if (!msg) return { ok: false, error: "no-message" };
    const git = gitFor(paths.company);
    try {
      await git.add(files); // explicit pathspec only — never -A / .
      await git.commit(msg, files); // commit only these paths
      return { ok: true };
    } catch (e) {
      return {
        ok: false,
        error: "git",
        message: e instanceof Error ? e.message : String(e),
      };
    }
  });
}

/** Push the current branch to its upstream (explicit user action). */
export function pushCompanyKb(): Promise<KbWriteResult> {
  return withLock(async () => {
    const paths = await resolveCompanyKbPaths();
    if (!existsSync(path.join(paths.company, ".git")))
      return { ok: false, error: "not-a-repo" };
    try {
      await gitFor(paths.company).push();
      return { ok: true };
    } catch (e) {
      return {
        ok: false,
        error: "git",
        message: e instanceof Error ? e.message : String(e),
      };
    }
  });
}

/** Pull + merge (never rebase). On conflict, leaves the tree as git did and
 *  returns the conflicted paths — never auto-resolves. */
export function pullCompanyKb(): Promise<KbWriteResult> {
  return withLock(async () => {
    const paths = await resolveCompanyKbPaths();
    if (!existsSync(path.join(paths.company, ".git")))
      return { ok: false, error: "not-a-repo" };
    const git = gitFor(paths.company);
    try {
      await git.pull();
      return { ok: true };
    } catch (e) {
      const st = await git.status().catch(() => null);
      if (st && st.conflicted.length)
        return { ok: false, error: "conflict", conflicted: st.conflicted };
      return {
        ok: false,
        error: "git",
        message: e instanceof Error ? e.message : String(e),
      };
    }
  });
}

// --- Configure the company KB folder --------------------------------------

/** Point the company KB at a user-managed folder (their own git clone / synced
 *  folder / Obsidian vault). The app ONLY writes .md files there — it never
 *  clones/commits/pushes; the user's own git tooling handles versioning. */
export async function setCompanyKbPath(
  folderPath: string,
): Promise<CompanyKbStatus> {
  const trimmed = folderPath.trim();
  if (!trimmed) return clearCompanyKb();
  await setKbCompanyPath(trimmed);
  await mkdir(path.join(trimmed, "meetings"), { recursive: true }).catch(
    () => undefined,
  );
  await mkdir(path.join(trimmed, "perso"), {
    recursive: true,
  }).catch(() => undefined);
  await ensurePersoIgnored(trimmed);
  await ensureScribeIgnored(trimmed);
  // The DB lives in <kb>/.scribe/ — reopen the singleton against the new folder
  // so subsequent queries (and the kb-index rebuild in the IPC layer) hit the
  // right vault.
  reopenDb();
  return getCompanyKbStatus();
}

/** Forget the company KB folder (the files on disk are left untouched). */
export async function clearCompanyKb(): Promise<CompanyKbStatus> {
  await setKbCompanyPath(null);
  return getCompanyKbStatus();
}

// --- Personal KB folder ---------------------------------------------------

/** Ensure the personal KB folder exists. When a company folder is configured,
 *  perso/ lives *inside* it (gitignored, never pushed); otherwise it's a
 *  standalone app-managed folder. No git init: under the safety lock the app
 *  performs no git, and a nested .git inside the company tree would corrupt
 *  commit routing. */
export function ensurePrivateKb(): Promise<void> {
  return withLock(async () => {
    const companyPath = await getKbCompanyPath();
    // No KB configured → never scaffold the hidden <userData>/kb/private
    // fallback. Personal notes only ever live in <kb>/perso once a KB is chosen.
    if (!companyPath) return;
    const paths = await resolveCompanyKbPaths();
    // Loose personal notes file at the perso root (no meetings/ container).
    await mkdir(paths.privateDir, { recursive: true });
    await ensurePersoIgnored(companyPath);
    await ensureScribeIgnored(companyPath);
  });
}

/** Per-file commit history (most recent first) for the versioning UI. */
export interface NoteCommit {
  hash: string;
  date_ms: number;
  author: string;
  message: string;
}

export function noteHistory(
  repo: "company" | "personal",
  absPath: string,
  limit = 50,
): Promise<NoteCommit[]> {
  return withLock(async () => {
    const paths = await resolveCompanyKbPaths();
    const dir = repo === "company" ? paths.company : paths.privateDir;
    if (!existsSync(dir)) return [];
    const git = gitFor(dir);
    if (!(await git.checkIsRepo().catch(() => false))) return [];
    try {
      const rel = path.relative(dir, absPath);
      const out = await git.raw([
        "log",
        `-${limit}`,
        "--format=%H%x1f%at%x1f%an%x1f%s",
        "--",
        rel,
      ]);
      return out
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
        .map((line) => {
          const [hash, at, author, message] = line.split("\x1f");
          return {
            hash,
            date_ms: Number(at) * 1000,
            author,
            message,
          };
        });
    } catch {
      return [];
    }
  });
}
