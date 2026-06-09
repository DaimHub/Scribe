"use client";

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";
import type { KbChange } from "@/lib/scribe-global";

/**
 * VS Code-style git decorations for the KB tree + a high-level "is this in git"
 * state for the doc/note headers. A single provider (mounted once at the app
 * root) fetches the company repo's uncommitted changes and its repo status, and
 * exposes lookups so rows (docs, folders, meeting notes) can show a status
 * letter + tinted name, and headers can show a plain-language versioning badge.
 * Only company/ files are tracked — perso/ is gitignored, so it reads as local.
 * Refreshes on the `tree:invalidated` broadcast (move / edit / commit / pull).
 */

export type GitStatusKind = KbChange["status"];

/** Plain-language versioning state for a single doc/note, for the headers. */
export type GitState =
  | { kind: "none" } // the KB folder isn't a git repo → nothing is versioned
  | { kind: "local" } // personal / gitignored → local only, never pushed
  | { kind: "clean" } // tracked & committed, no local changes
  | { kind: "changed"; status: GitStatusKind }; // uncommitted local change

const META: Record<GitStatusKind, { letter: string; cls: string; label: string }> =
  {
    modified: { letter: "M", cls: "text-amber-600 dark:text-amber-400", label: "Modified" },
    added: { letter: "A", cls: "text-emerald-600 dark:text-emerald-400", label: "Added" },
    deleted: { letter: "D", cls: "text-red-600 dark:text-red-400", label: "Deleted" },
    renamed: { letter: "R", cls: "text-sky-600 dark:text-sky-400", label: "Renamed" },
    untracked: { letter: "U", cls: "text-emerald-600 dark:text-emerald-400", label: "Untracked" },
    conflicted: { letter: "!", cls: "text-destructive", label: "Conflict" },
  };

/** Tailwind text-color class for a status (for tinting a file/meeting name). */
export function gitStatusClass(s: GitStatusKind | undefined): string | undefined {
  return s ? META[s].cls : undefined;
}

/** A one-letter git status badge (M / A / D / R / U / !). */
export function GitStatusBadge({
  status,
  className,
}: {
  status: GitStatusKind;
  className?: string;
}) {
  const m = META[status];
  return (
    <span
      title={m.label}
      className={cn(
        "w-3 shrink-0 text-center font-mono text-[11px] font-semibold",
        m.cls,
        className,
      )}
    >
      {m.letter}
    </span>
  );
}

type Ctx = {
  /** Git status for a tracked file at this absolute path (undefined = clean). */
  pathStatus: (abs: string) => GitStatusKind | undefined;
  /** Git status for a meeting's note file, matched by the id8 in its filename. */
  meetingStatus: (meetingId: string) => GitStatusKind | undefined;
  /** Repo-relative path of a changed file at this absolute path (for kbFileDiff).
   *  `undefined` when the file has no uncommitted change. */
  relFor: (abs: string) => string | undefined;
  /** Repo-relative path of a changed meeting note, matched by its id8.
   *  Prefers the live side of a move, so a moved note diffs its new path. */
  meetingRelPath: (meetingId: string) => string | undefined;
  /** Whether any uncommitted change lives under this absolute folder. */
  folderHasChange: (absDir: string) => boolean;
  /** Number of uncommitted changes under this absolute folder. */
  folderChangeCount: (absDir: string) => number;
  /** Whether the company KB folder is a git repo at all. */
  repoCloned: boolean;
  /** Plain-language versioning state for a doc file (by absolute path). */
  fileState: (abs: string) => GitState;
  /** Plain-language versioning state for a meeting note. Visibility decides
   *  perso (local) vs company (tracked). */
  meetingState: (
    meetingId: string,
    visibility: "company" | "personal",
  ) => GitState;
};

const NOOP: Ctx = {
  pathStatus: () => undefined,
  meetingStatus: () => undefined,
  relFor: () => undefined,
  meetingRelPath: () => undefined,
  folderHasChange: () => false,
  folderChangeCount: () => 0,
  repoCloned: false,
  fileState: () => ({ kind: "none" }),
  meetingState: (_id, visibility) =>
    visibility === "company" ? { kind: "none" } : { kind: "local" },
};

const KbGitStatusContext = createContext<Ctx>(NOOP);

export const useKbGitStatusCtx = (): Ctx => useContext(KbGitStatusContext);

/** Normalize a meeting id to the 8-char id embedded in its note filename. */
function id8Of(meetingId: string): string {
  return meetingId.replace(/-/g, "").slice(0, 8);
}

/**
 * Collapse the (possibly multiple) git statuses a single note id8 picks up into
 * one. An uncommitted MOVE yields two changes for the same note — `deleted` at
 * the old path + `untracked`/`added` at the new — and a naive last-wins map can
 * surface "deleted" for a note that plainly still exists. So: a live status
 * (the note is still there) always beats `deleted`, and a delete paired with a
 * live change reads as a move (`renamed`).
 */
function mergeId8Status(
  prev: GitStatusKind | undefined,
  next: GitStatusKind,
): GitStatusKind {
  if (!prev || prev === next) return next;
  if (prev === "deleted" || next === "deleted") return "renamed";
  // Two distinct live statuses for one note (rare) — modified is the most telling.
  return prev === "modified" || next === "modified" ? "modified" : next;
}

export function KbGitStatusProvider({ children }: { children: ReactNode }) {
  const [changes, setChanges] = useState<KbChange[]>([]);
  const [cloned, setCloned] = useState(false);
  const [companyPath, setCompanyPath] = useState<string | null>(null);

  useEffect(() => {
    const load = () => {
      // Stale-bridge guard: a running app predating this build lacks the IPC.
      if (typeof window.scribe?.llm?.listKbChanges !== "function") {
        setChanges([]);
        setCloned(false);
        setCompanyPath(null);
        return;
      }
      void window.scribe.llm
        .listKbChanges()
        .then(setChanges)
        .catch(() => setChanges([]));
      void window.scribe.llm
        .getCompanyKbStatus()
        .then((s) => {
          setCloned(!!s?.cloned);
          setCompanyPath(s?.companyPath ?? null);
        })
        .catch(() => {
          setCloned(false);
          setCompanyPath(null);
        });
    };
    load();
    const off = window.scribe.tree.onInvalidated(load);
    return () => off?.();
  }, []);

  const value = useMemo<Ctx>(() => {
    const byPath = new Map<string, GitStatusKind>();
    const byId8 = new Map<string, GitStatusKind>();
    // Repo-relative path (for kbFileDiff) keyed by absolute path and by note id8.
    const relByPath = new Map<string, string>();
    const relById8 = new Map<string, string>();
    for (const c of changes) {
      byPath.set(c.absPath, c.status);
      relByPath.set(c.absPath, c.path);
      // Note filenames end with `-<id8>.md` (date-slug-id8). Match a meeting to
      // its changed note via that id8 — the stable part, independent of title.
      // A moved note hits this id8 twice (old=deleted, new=live) → merge so the
      // move never reads as "deleted".
      const base = c.absPath.split(/[/\\]/).pop() ?? "";
      const id8 = base.replace(/\.(md|markdown)$/i, "").split("-").pop() ?? "";
      if (id8) {
        byId8.set(id8, mergeId8Status(byId8.get(id8), c.status));
        // Diff the live side of a move (new path), not the deleted old path.
        if (!relById8.has(id8) || c.status !== "deleted")
          relById8.set(id8, c.path);
      }
    }
    // perso/ lives inside the company folder (gitignored) → its files are local.
    const persoPrefix = companyPath
      ? companyPath.replace(/[/\\]+$/, "") + "/perso"
      : null;
    const isPerso = (abs: string) =>
      !!persoPrefix &&
      (abs === persoPrefix || abs.startsWith(persoPrefix + "/"));
    return {
      pathStatus: (abs) => byPath.get(abs),
      meetingStatus: (id) => byId8.get(id8Of(id)),
      relFor: (abs) => relByPath.get(abs),
      meetingRelPath: (id) => relById8.get(id8Of(id)),
      folderHasChange: (absDir) => {
        const p = absDir.endsWith("/") ? absDir : absDir + "/";
        return changes.some((c) => c.absPath.startsWith(p));
      },
      folderChangeCount: (absDir) => {
        const p = absDir.endsWith("/") ? absDir : absDir + "/";
        return changes.reduce(
          (n, c) => (c.absPath.startsWith(p) ? n + 1 : n),
          0,
        );
      },
      repoCloned: cloned,
      fileState: (abs) => {
        if (isPerso(abs)) return { kind: "local" };
        if (!cloned) return { kind: "none" };
        const st = byPath.get(abs);
        return st ? { kind: "changed", status: st } : { kind: "clean" };
      },
      meetingState: (id, visibility) => {
        if (visibility !== "company") return { kind: "local" };
        if (!cloned) return { kind: "none" };
        const st = byId8.get(id8Of(id));
        return st ? { kind: "changed", status: st } : { kind: "clean" };
      },
    };
  }, [changes, cloned, companyPath]);

  return (
    <KbGitStatusContext.Provider value={value}>
      {children}
    </KbGitStatusContext.Provider>
  );
}

/** Resolve a GitState into a glyph + label + tooltip + text color, translated. */
function useGitStateView(state: GitState): {
  glyph: string;
  label: string;
  tip: string;
  cls: string;
} {
  const t = useT();
  switch (state.kind) {
    case "none":
      return {
        glyph: "○",
        label: t("gitState.notVersioned"),
        tip: t("gitState.notVersionedTip"),
        cls: "text-muted-foreground",
      };
    case "local":
      return {
        glyph: "●",
        label: t("gitState.local"),
        tip: t("gitState.localTip"),
        cls: "text-sky-600 dark:text-sky-400",
      };
    case "clean":
      return {
        glyph: "✓",
        label: t("gitState.versioned"),
        tip: t("gitState.versionedTip"),
        cls: "text-emerald-600 dark:text-emerald-400",
      };
    case "changed": {
      const m = META[state.status];
      const label =
        state.status === "modified"
          ? t("gitState.modified")
          : state.status === "untracked"
            ? t("gitState.untracked")
            : state.status === "added"
              ? t("gitState.added")
              : state.status === "renamed"
                ? t("gitState.renamed")
                : state.status === "deleted"
                  ? t("gitState.deleted")
                  : t("gitState.conflict");
      return { glyph: m.letter, label, tip: t("gitState.changedTip"), cls: m.cls };
    }
  }
}

/**
 * Plain-language "is this in git + its status" badge for doc/note headers:
 * Versioned (tracked, clean) · Modified / Uncommitted / … (local diff) · Local
 * (perso, never pushed) · Not versioned (no git repo). Matches the app's badge
 * aesthetic (bordered muted pill); the glyph + label carry the status color.
 */
export function GitStateBadge({
  state,
  className,
}: {
  state: GitState;
  className?: string;
}) {
  const { glyph, label, tip, cls } = useGitStateView(state);
  return (
    <span
      title={tip}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md border bg-muted/40 px-1.5 py-0.5 text-[11px] font-medium",
        className,
      )}
    >
      <span className={cn("font-mono leading-none", cls)}>{glyph}</span>
      <span className={cls}>{label}</span>
    </span>
  );
}
