"use client";

import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "@/lib/utils";

/**
 * Renders a markdown string. Two variants:
 * - "compact" (default): headings shrunk so an LLM summary opening with `## …`
 *   doesn't blow up the layout — used in the meeting summary cards.
 * - "document": full-document heading scale (h1 large → h4) for reading a whole
 *   KB note like Obsidian does.
 *
 * Obsidian-style callouts (`> [!note] title`) are normalized to a labelled
 * blockquote so the `[!type]` marker isn't dumped as literal text. GFM (tables,
 * task lists, strikethrough) is on.
 */

/** Normalize Obsidian callouts `> [!type] title` → `> **TYPE** — title` so the
 *  raw `[!type]` token isn't rendered literally. Folding markers (+/-) are
 *  dropped. Non-callout blockquotes are untouched. */
function transformCallouts(md: string): string {
  return md.replace(
    /^(\s*>\s?)\[!(\w+)\][+-]?\s*(.*)$/gm,
    (_m, prefix: string, type: string, title: string) => {
      const label = type.toUpperCase();
      const rest = title.trim();
      return rest ? `${prefix}**${label}** — ${rest}` : `${prefix}**${label}**`;
    },
  );
}

const COMPACT_HEADINGS: Components = {
  h1: ({ children }) => (
    <h3 className="mt-4 text-base font-semibold tracking-tight">{children}</h3>
  ),
  h2: ({ children }) => (
    <h4 className="mt-4 text-sm font-semibold tracking-tight">{children}</h4>
  ),
  h3: ({ children }) => (
    <h5 className="mt-3 text-sm font-semibold tracking-tight">{children}</h5>
  ),
  h4: ({ children }) => (
    <h6 className="mt-3 text-sm font-semibold tracking-tight">{children}</h6>
  ),
};

const DOCUMENT_HEADINGS: Components = {
  h1: ({ children }) => (
    <h1 className="mt-6 mb-1 text-2xl font-bold tracking-tight first:mt-0">
      {children}
    </h1>
  ),
  h2: ({ children }) => (
    <h2 className="mt-6 mb-1 text-xl font-semibold tracking-tight">
      {children}
    </h2>
  ),
  h3: ({ children }) => (
    <h3 className="mt-5 mb-0.5 text-lg font-semibold tracking-tight">
      {children}
    </h3>
  ),
  h4: ({ children }) => (
    <h4 className="mt-4 text-base font-semibold tracking-tight">{children}</h4>
  ),
};

export function Markdown({
  children,
  className,
  components,
  inline = false,
  variant = "compact",
}: {
  children: string;
  className?: string;
  components?: Components;
  /** When true, strips the outer block wrapper from a single paragraph
   *  (useful for rendering markdown inside a flow of inline text like a
   *  bullet list with prefix labels). */
  inline?: boolean;
  /** Heading scale: "compact" for snippets, "document" for full notes. */
  variant?: "compact" | "document";
}) {
  const inlineComponents: Components = inline
    ? {
        p: ({ children }) => <>{children}</>,
      }
    : {};

  return (
    <div className={cn("scribe-md", className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children }) => (
            <a
              href={href}
              target="_blank"
              rel="noreferrer noopener"
              className="text-primary underline decoration-primary/40 underline-offset-2 hover:decoration-primary"
            >
              {children}
            </a>
          ),
          p: ({ children }) => (
            <p className="leading-relaxed [&:not(:first-child)]:mt-3">
              {children}
            </p>
          ),
          ul: ({ children }) => (
            <ul className="my-2 ml-5 list-disc space-y-1">{children}</ul>
          ),
          ol: ({ children }) => (
            <ol className="my-2 ml-5 list-decimal space-y-1">{children}</ol>
          ),
          li: ({ children }) => <li className="leading-relaxed">{children}</li>,
          ...(variant === "document" ? DOCUMENT_HEADINGS : COMPACT_HEADINGS),
          blockquote: ({ children }) => (
            <blockquote className="my-2 border-l-2 border-primary/40 bg-muted/40 py-1 pl-3 pr-2 text-muted-foreground">
              {children}
            </blockquote>
          ),
          code: ({ className, children }) => {
            const isInline = !className;
            if (isInline) {
              return (
                <code className="rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]">
                  {children}
                </code>
              );
            }
            return (
              <code className="block whitespace-pre-wrap font-mono text-[0.85em]">
                {children}
              </code>
            );
          },
          pre: ({ children }) => (
            <pre className="my-2 overflow-x-auto rounded-md bg-muted p-3 text-[0.85em]">
              {children}
            </pre>
          ),
          hr: () => <hr className="my-4 border-border" />,
          table: ({ children }) => (
            <div className="my-2 overflow-x-auto">
              <table className="w-full border-collapse text-sm">{children}</table>
            </div>
          ),
          th: ({ children }) => (
            <th className="border-b border-border px-2 py-1 text-left font-semibold">
              {children}
            </th>
          ),
          td: ({ children }) => (
            <td className="border-b border-border/50 px-2 py-1">{children}</td>
          ),
          ...inlineComponents,
          ...components,
        }}
      >
        {transformCallouts(children)}
      </ReactMarkdown>
    </div>
  );
}
