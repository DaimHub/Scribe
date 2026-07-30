import { useScribe } from "@/lib/store";
import { useT } from "@/lib/i18n";

/**
 * Shared drag helper for moving KB files/folders, used by the sidebar tree
 * (meeting-sections) and the Versioning view (git-dashboard). The drag
 * interaction itself is driven by the tree widget (`components/scribe/kb-tree`),
 * whose drop is resolved into a move by `lib/kb-tree-data`; this module exposes
 * the section label and the move action.
 */

/** Section a KB node belongs to. Cross-section moves (the personal root is
 *  nested under the company root on disk) are gated behind a Perso↔Team
 *  confirmation by the KB tree's drop resolver. */
export type KbSection = "company" | "personal";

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
