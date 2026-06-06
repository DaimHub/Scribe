import type { KbTreeNode, MeetingRow } from "@/lib/scribe-global";

/**
 * Pure helpers shared by the two KB-tree renderers (the RÉUNIONS sidebar and the
 * Git/versioning dashboard). They merge meeting notes — kept out of the raw file
 * tree (`listKbTree` filters them) — back into their folders by `kb_folder`, so
 * both views show a meeting where its note actually lives.
 */

/** Path of `abs` relative to a section's repo root (the key a meeting's
 *  kb_folder matches). */
export function relTo(root: string, abs: string): string {
  return abs.startsWith(root)
    ? abs.slice(root.length).replace(/^[/\\]+/, "")
    : abs;
}

/** Meetings whose note is filed exactly under `relPath`. */
export function meetingsInFolder(
  items: MeetingRow[],
  relPath: string,
): MeetingRow[] {
  return items.filter((m) => m.kb_folder === relPath);
}

/** Every folder's relative path present in the tree. */
export function collectFolderRels(
  nodes: KbTreeNode[],
  root: string,
  out: Set<string>,
): Set<string> {
  for (const n of nodes) {
    if (n.type === "dir") {
      out.add(relTo(root, n.path));
      collectFolderRels(n.children ?? [], root, out);
    }
  }
  return out;
}

/** Meetings rendered at the section root: the loose ones (no kb_folder) plus any
 *  whose folder no longer exists (e.g. it was moved/renamed) — so a meeting is
 *  never lost, it just falls back to the top of its section. */
export function looseMeetings(
  items: MeetingRow[],
  nodes: KbTreeNode[],
  root: string,
): MeetingRow[] {
  const rels = collectFolderRels(nodes, root, new Set());
  return items.filter((m) => !m.kb_folder || !rels.has(m.kb_folder));
}

/** Count Markdown files in a KB tree (recursively). */
export function countFiles(nodes: KbTreeNode[]): number {
  let n = 0;
  for (const node of nodes) {
    if (node.type === "file") n += 1;
    else if (node.children) n += countFiles(node.children);
  }
  return n;
}
