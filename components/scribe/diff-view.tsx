"use client";

import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import type { KbDiff } from "@/lib/scribe-global";

/** Split a unified diff into colorable lines. Untracked files (whose `text` is
 *  their full content) render as all-added. Shared by the Versioning dashboard's
 *  inline review pane and the per-page Changes side-panel. */
export function diffLines(
  d: KbDiff,
): { kind: "add" | "del" | "hunk" | "meta" | "ctx"; text: string }[] {
  if (d.untracked)
    return d.text.split("\n").map((text) => ({ kind: "add" as const, text }));
  return d.text.split("\n").map((l) => {
    if (l.startsWith("@@")) return { kind: "hunk" as const, text: l };
    if (
      l.startsWith("+++") ||
      l.startsWith("---") ||
      l.startsWith("diff ") ||
      l.startsWith("index ") ||
      l.startsWith("new file") ||
      l.startsWith("deleted file") ||
      l.startsWith("rename ") ||
      l.startsWith("similarity ")
    )
      return { kind: "meta" as const, text: l };
    if (l.startsWith("+")) return { kind: "add" as const, text: l };
    if (l.startsWith("-")) return { kind: "del" as const, text: l };
    return { kind: "ctx" as const, text: l };
  });
}

/** Colored unified-diff renderer. `null` shows a loading placeholder; an empty
 *  diff shows "no textual changes". `className` is merged onto the scrollable
 *  `<pre>` so callers control height/margins (inline list vs full-height panel). */
export function DiffView({
  diff,
  className,
}: {
  diff: KbDiff | null;
  className?: string;
}) {
  const t = useT();
  if (!diff)
    return <div className="px-2 py-2 text-xs text-muted-foreground">…</div>;
  if (!diff.text.trim())
    return (
      <div className="px-2 py-2 text-xs text-muted-foreground">
        {t("git.noDiff")}
      </div>
    );
  return (
    <pre
      className={cn(
        "overflow-auto rounded-md border bg-muted/30 p-2 font-mono text-[11px] leading-relaxed",
        className,
      )}
    >
      {diffLines(diff).map((ln, i) => (
        <div
          key={i}
          className={cn(
            "whitespace-pre-wrap",
            ln.kind === "add" &&
              "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
            ln.kind === "del" &&
              "bg-red-500/10 text-red-700 dark:text-red-300",
            ln.kind === "hunk" && "text-sky-600 dark:text-sky-400",
            ln.kind === "meta" && "text-muted-foreground",
          )}
        >
          {ln.text || " "}
        </div>
      ))}
    </pre>
  );
}
