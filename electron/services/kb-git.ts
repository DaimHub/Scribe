import { app } from "electron";
import { existsSync } from "node:fs";
import { appendFile, mkdir, readFile, rm } from "node:fs/promises";
import path from "node:path";
import { simpleGit, type SimpleGit } from "simple-git";
import {
  getKbCompanyPath,
  getKbCompanyRepoUrl,
  setKbCompanyPath,
  setKbCompanyRepoUrl,
} from "./settings.js";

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

function isCloned(paths: CompanyKbPaths): boolean {
  // The working tree's .git is a gitlink file (separate-git-dir), so the real
  // signal is the external git dir plus the working tree both existing.
  return existsSync(paths.gitDir) && existsSync(paths.company);
}

/**
 * SAFETY LOCK — the app must NOT mutate git on the KB repos.
 *
 * An earlier auto-`git add -A` + auto-push wiped a remote: when the working
 * tree didn't match HEAD (after a re-clone / a manual push the app's clone
 * never pulled), `add -A` staged mass *deletions*, committed an empty tree,
 * and pushed it. Until versioning is redesigned around a user-managed repo
 * folder, every git WRITE here (commit / push / merge / clone-on-autosync) is
 * a no-op. Read-only status + log remain so the UI can still show history.
 */
const GIT_WRITE_DISABLED: boolean = true;

// --- Git op serialization -------------------------------------------------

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

let lastPullMs: number | null = null;
let lastError: string | null = null;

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
    lastPullMs,
    lastError,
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

// --- Clone / setup --------------------------------------------------------

/** Clone the configured company repo if not already present, creating the
 *  2-section layout. Idempotent — a no-op when already cloned. */
export function ensureCompanyKbCloned(): Promise<CompanyKbStatus> {
  return withLock(async () => {
    if (GIT_WRITE_DISABLED) return computeStatus();
    const repoUrl = await getKbCompanyRepoUrl();
    if (!repoUrl) throw new Error("No company KB repo URL configured.");
    const paths = await resolveCompanyKbPaths();
    await mkdir(paths.root, { recursive: true });
    await mkdir(paths.privateDir, { recursive: true });
    await mkdir(path.dirname(paths.gitDir), { recursive: true });
    if (!isCloned(paths)) {
      // A separate-git-dir left over from a previous root (no matching working
      // tree) makes clone fail — drop it so we re-clone cleanly.
      if (existsSync(paths.gitDir) && !existsSync(paths.company)) {
        await rm(paths.gitDir, { recursive: true, force: true });
      }
      await gitFor(paths.root).clone(repoUrl, paths.company, [
        `--separate-git-dir=${paths.gitDir}`,
      ]);
      lastPullMs = Date.now();
      lastError = null;
    }
    return computeStatus();
  });
}

// --- Pull (background-safe, fast-forward only) ----------------------------

/** Fetch + fast-forward the company tree from the remote. Never merges a
 *  diverged history and (with ifClean) never touches a dirty tree, so it's
 *  safe to run unattended — divergence is left for manual sync. Best-effort:
 *  offline / not-configured just records the error and returns. */
export function pullCompanyKb(opts: { ifClean?: boolean } = {}): Promise<void> {
  return withLock(async () => {
    if (GIT_WRITE_DISABLED) return;
    const repoUrl = await getKbCompanyRepoUrl();
    const paths = await resolveCompanyKbPaths();
    if (!repoUrl || !isCloned(paths)) return;
    try {
      const git = gitFor(paths.company);
      if (opts.ifClean && !(await git.status()).isClean()) return;
      await git.fetch();
      // Fast-forward only — refuse to create merge commits in the background.
      await git
        .raw(["merge", "--ff-only", "@{u}"])
        .catch(() => undefined /* diverged or no upstream → manual sync */);
      lastPullMs = Date.now();
      lastError = null;
    } catch (e) {
      lastError = e instanceof Error ? e.message : String(e);
    }
  });
}

/** Pre-generation pull: keep the KB current before the notes agent reads it,
 *  but debounce so back-to-back generations don't each hit the network. */
export async function pullCompanyKbForGeneration(): Promise<void> {
  if (lastPullMs && Date.now() - lastPullMs < 60_000) return;
  await pullCompanyKb({ ifClean: true });
}

// --- Push (share company commits) -----------------------------------------

let pushTimer: NodeJS.Timeout | null = null;

/** Debounced push of the company repo — coalesces a burst of note commits into
 *  one network push a few seconds later so "Team" notes actually reach the
 *  remote without a push per keystroke. */
function schedulePush(): void {
  if (GIT_WRITE_DISABLED) return;
  if (pushTimer) return;
  pushTimer = setTimeout(() => {
    pushTimer = null;
    void pushCompanyKb().catch(() => undefined);
  }, 5000);
  pushTimer.unref?.();
}

/** Push committed company changes to the remote. Best-effort: offline / no
 *  upstream / auth failure just records the error. */
export function pushCompanyKb(): Promise<void> {
  return withLock(async () => {
    if (GIT_WRITE_DISABLED) return;
    const paths = await resolveCompanyKbPaths();
    if (!isCloned(paths)) return;
    try {
      const git = gitFor(paths.company);
      const st = await git.status();
      if (st.tracking && st.ahead > 0) {
        await git.raw(["push"]);
      } else if (!st.tracking && st.current) {
        await git.raw(["push", "-u", "origin", st.current]);
      }
      lastError = null;
    } catch (e) {
      lastError = e instanceof Error ? e.message : String(e);
    }
  });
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

// --- Manual full sync (commit local edits, merge, push) -------------------

/** User-triggered sync: commit any local edits in company/, merge the remote,
 *  and push. On merge conflict the working tree is left for the user to
 *  resolve and nothing is pushed; the conflicted files are reported. */
export function syncCompanyKb(): Promise<CompanyKbStatus> {
  return withLock(async () => {
    if (GIT_WRITE_DISABLED) return computeStatus();
    const repoUrl = await getKbCompanyRepoUrl();
    const paths = await resolveCompanyKbPaths();
    if (!repoUrl) throw new Error("No company KB repo URL configured.");
    if (!isCloned(paths)) throw new Error("Company KB is not cloned yet.");
    const git = gitFor(paths.company);
    try {
      if (!(await git.status()).isClean()) {
        await git.add(["-A"]);
        await git.commit(`scribe: KB edits ${new Date().toISOString()}`);
      }
      await git.fetch();
      try {
        await git.raw(["merge", "@{u}"]);
      } catch {
        const conflicted = (await git.status()).conflicted;
        if (conflicted.length) {
          lastError = `Merge conflict in ${conflicted.length} file(s) — resolve them in ${paths.company}, then sync again.`;
          return computeStatus();
        }
        // No upstream yet (fresh remote) — fall through to push to create it.
      }
      const post = await git.status();
      if (post.ahead > 0 || !post.tracking) {
        const branch = post.current ?? "HEAD";
        if (post.tracking) {
          await git.raw(["push"]);
        } else {
          await git.raw(["push", "-u", "origin", branch]);
        }
      }
      lastPullMs = Date.now();
      lastError = null;
    } catch (e) {
      lastError = e instanceof Error ? e.message : String(e);
    }
    return computeStatus();
  });
}

// --- Disconnect -----------------------------------------------------------

/** Point the company KB at a user-managed folder (their own git clone / synced
 *  folder / Obsidian vault). The app ONLY writes .md files there — it never
 *  clones/commits/pushes; the user's own git tooling handles versioning. Also
 *  clears any legacy repo URL so the old auto-clone/push flow stays off. */
export async function setCompanyKbPath(
  folderPath: string,
): Promise<CompanyKbStatus> {
  const trimmed = folderPath.trim();
  if (!trimmed) return clearCompanyKb();
  await setKbCompanyPath(trimmed);
  await setKbCompanyRepoUrl(null);
  await mkdir(path.join(trimmed, "meetings"), { recursive: true }).catch(
    () => undefined,
  );
  await mkdir(path.join(trimmed, "perso", "meetings"), {
    recursive: true,
  }).catch(() => undefined);
  await ensurePersoIgnored(trimmed);
  return getCompanyKbStatus();
}

/** Forget the company KB folder (the files on disk are left untouched). */
export async function clearCompanyKb(): Promise<CompanyKbStatus> {
  await setKbCompanyPath(null);
  await setKbCompanyRepoUrl(null);
  return getCompanyKbStatus();
}

// --- Background auto-sync --------------------------------------------------

let autoTimer: NodeJS.Timeout | null = null;

/** Pull on launch and every 15 minutes thereafter (fast-forward only, dirty
 *  tree skipped). Cheap for a small text repo and keeps "others' updates"
 *  flowing in without user action. */
export function startCompanyKbAutoSync(): void {
  if (GIT_WRITE_DISABLED) return;
  if (autoTimer) return;
  void pullCompanyKb({ ifClean: true }).catch(() => undefined);
  autoTimer = setInterval(
    () => void pullCompanyKb({ ifClean: true }).catch(() => undefined),
    15 * 60_000,
  );
  autoTimer.unref?.();
}

export function stopCompanyKbAutoSync(): void {
  if (autoTimer) {
    clearInterval(autoTimer);
    autoTimer = null;
  }
}

// --- Personal repo + per-note commits -------------------------------------

/** Ensure the personal KB folder exists. When a company folder is configured,
 *  perso/ lives *inside* it (gitignored, never pushed); otherwise it's a
 *  standalone app-managed folder. No git init: under the safety lock the app
 *  performs no git, and a nested .git inside the company tree would corrupt
 *  commit routing. */
export function ensurePrivateKb(): Promise<void> {
  return withLock(async () => {
    const paths = await resolveCompanyKbPaths();
    await mkdir(path.join(paths.privateDir, "meetings"), { recursive: true });
    const companyPath = await getKbCompanyPath();
    if (companyPath) await ensurePersoIgnored(companyPath);
  });
}

/** On launch: if a company repo is configured, make sure it's cloned into the
 *  managed root (re-clones if a previous root left it elsewhere). No-op when
 *  unconfigured. */
export async function bootstrapCompanyKb(): Promise<void> {
  if (GIT_WRITE_DISABLED) return;
  if (await getKbCompanyRepoUrl()) {
    await ensureCompanyKbCloned().catch((e) =>
      console.warn("[kb] company clone bootstrap failed:", e),
    );
  }
}

/** Stage + commit current changes in a note repo (company or personal) with a
 *  message. No-op when the tree is clean. Company pushes are left to the
 *  background auto-sync so per-note edits don't each hit the network. */
export function commitKbNote(
  repo: "company" | "personal",
  message: string,
): Promise<void> {
  return withLock(async () => {
    if (GIT_WRITE_DISABLED) return;
    const paths = await resolveCompanyKbPaths();
    const dir = repo === "company" ? paths.company : paths.privateDir;
    if (!existsSync(dir)) return;
    const git = gitFor(dir);
    if (!(await git.checkIsRepo().catch(() => false))) return;
    if ((await git.status()).isClean()) return;
    await git.add(["-A"]);
    await git.commit(message);
    // Share "Team" notes: push (debounced) so they reach the remote without a
    // push per edit. Personal stays local (no remote).
    if (repo === "company") schedulePush();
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
