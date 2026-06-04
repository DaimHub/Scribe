import { useScribe } from "@/lib/store";
import { useT } from "@/lib/i18n";

/**
 * Shared drag-and-drop helpers for moving KB files/folders, used by both the
 * sidebar tree (meeting-sections) and the Versioning view (git-dashboard).
 *
 * A drag carries "<section>\n<absolutePath>" under a custom MIME type so OS-file
 * / plain-text drags don't match, and so the destination can enforce that moves
 * stay within a section (v1) — the personal root is nested under the company
 * root on disk, so a path-prefix check alone can't tell them apart.
 */

/** Section a KB node belongs to — drags are restricted within a section (v1). */
export type KbSection = "company" | "personal";

export const KB_DRAG_MIME = "application/x-scribe-kb-path";

export function encodeKbDrag(section: KbSection, p: string): string {
  return `${section}\n${p}`;
}

export function decodeKbDrag(
  data: string,
): { section: KbSection; path: string } | null {
  const nl = data.indexOf("\n");
  if (nl < 0) return null;
  const section = data.slice(0, nl);
  if (section !== "company" && section !== "personal") return null;
  return { section, path: data.slice(nl + 1) };
}

/**
 * Returns a `move(src, destDir)` that moves a KB entry into another folder,
 * keeps any open doc tab pointing at the moved file, and surfaces failures as a
 * toast (incl. a stale-preload-bridge guard — `electron/**` has no hot-reload,
 * so a running app that predates this build is missing the IPC method). The
 * tree refetches on its own via the existing `tree:invalidated` broadcast.
 */
export function useKbMove(): (src: string, destDir: string) => void {
  const renameOpenDoc = useScribe((s) => s.renameOpenDoc);
  const reportError = useScribe((s) => s.reportError);
  const t = useT();
  return (src: string, destDir: string): void => {
    if (!src || !destDir || src === destDir) return;
    if (destDir.startsWith(src + "/")) return; // never into its own subtree
    if (typeof window.scribe?.llm?.moveKbEntry !== "function") {
      reportError(t("kb.moveRestart"));
      return;
    }
    void (async () => {
      try {
        const newPath = await window.scribe.llm.moveKbEntry(src, destDir);
        if (newPath) renameOpenDoc(src, newPath);
        else reportError(t("kb.moveFailed"));
      } catch {
        reportError(t("kb.moveFailed"));
      }
    })();
  };
}
