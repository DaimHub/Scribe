"use client";

import { useEffect, useState } from "react";
import type { Pipeline } from "@/lib/scribe-global";
import { useT } from "@/lib/i18n";
import type { TranslationKey } from "@/lib/i18n/dictionaries";

export function parsePipeline(json: string | null): Pipeline | null {
  if (!json) return null;
  try {
    return JSON.parse(json) as Pipeline;
  } catch {
    return null;
  }
}

// Step-only labels — the model name fields. The template metadata on
// Pipeline (notes_template_id / notes_template_name) is intentionally
// excluded; it surfaces in the dedicated template picker row instead.
const PIPELINE_LABELS: Partial<Record<keyof Pipeline, TranslationKey>> = {
  transcribe: "pipeline.transcribe",
  align: "pipeline.align",
  diarize: "pipeline.diarize",
  notes: "pipeline.notes",
};

export function PipelineBadges({ pipeline }: { pipeline: Pipeline }) {
  const t = useT();
  const entries = (
    Object.entries(pipeline) as Array<[keyof Pipeline, string | undefined]>
  ).filter(
    (e): e is [keyof Pipeline, string] => !!e[1] && !!PIPELINE_LABELS[e[0]],
  );
  if (entries.length === 0 && !pipeline.notes_usage) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {entries.map(([step, model]) => (
        <span
          key={step}
          className="inline-flex items-center gap-1.5 rounded-md border bg-muted/40 px-1.5 py-0.5 font-mono text-[10px]"
          title={`${t(PIPELINE_LABELS[step]!)}: ${model}`}
        >
          <span className="uppercase tracking-wider text-muted-foreground">
            {t(PIPELINE_LABELS[step]!)}
          </span>
          <span className="text-foreground/80">{model}</span>
        </span>
      ))}
      {pipeline.notes_usage && <UsageBadge usage={pipeline.notes_usage} />}
      {pipeline.notes_usage?.tools_used &&
        pipeline.notes_usage.tools_used.length > 0 && (
          <KbUsageBadge tools={pipeline.notes_usage.tools_used} />
        )}
      {pipeline.notes_usage && (
        <ProvenanceBadge usage={pipeline.notes_usage} />
      )}
    </div>
  );
}

function KbUsageBadge({
  tools,
}: {
  tools: NonNullable<NonNullable<Pipeline["notes_usage"]>["tools_used"]>;
}) {
  const t = useT();
  // Group by name to make the chip readable: "Read 5 · Grep 2 · Glob 1"
  // rather than dumping every individual call.
  const byName = new Map<string, number>();
  for (const tc of tools) {
    byName.set(tc.name, (byName.get(tc.name) ?? 0) + 1);
  }
  const summary = Array.from(byName.entries())
    .sort(([, a], [, b]) => b - a)
    .map(([name, n]) => (n > 1 ? `${name} ${n}` : name))
    .join(" · ");
  // Tooltip lists each individual call with its target (truncated).
  const tooltip = tools
    .map((tc) => {
      if (!tc.target) return tc.name;
      const short =
        tc.target.length > 80 ? "…" + tc.target.slice(-80) : tc.target;
      return `${tc.name} ${short}`;
    })
    .join("\n");
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-md border bg-muted/40 px-1.5 py-0.5 font-mono text-[10px]"
      title={tooltip}
    >
      <span className="uppercase tracking-wider text-muted-foreground">{t("usage.kb")}</span>
      <span className="text-foreground/80">{t("usage.calls", { count: tools.length })}</span>
      <span className="text-muted-foreground">· {summary}</span>
    </span>
  );
}

/** Objective provenance — what the model ACTUALLY did, derived from the
 *  tool-call log (notes_usage.tools_used), not from anything the model claims.
 *  MCP = a scribe MCP tool was called; KB = a knowledge-base file was read;
 *  Skill = a domain/glossary file (Acronymes / Glossaire / CLAUDE.md) was read. */
function ProvenanceBadge({
  usage,
}: {
  usage: NonNullable<Pipeline["notes_usage"]>;
}) {
  const tools = usage.tools_used ?? [];
  const READ_TOOLS =
    /^(read_file|read_text_file|read_multiple_files|search_files|list_directory|directory_tree|get_file_info|Read|Grep|Glob|LS)$/;
  const mcp = tools.some((tc) => tc.name.startsWith("mcp__"));
  const kb = tools.some((tc) => READ_TOOLS.test(tc.name));
  const skill = tools.some(
    (tc) =>
      !!tc.target && /acronyme|glossaire|claude\.md|m[ée]ta/i.test(tc.target),
  );
  const flag = (on: boolean, label: string) => (
    <span
      className={
        on
          ? "text-emerald-600 dark:text-emerald-500"
          : "text-muted-foreground/40"
      }
    >
      {on ? "✓" : "✗"}&nbsp;{label}
    </span>
  );
  return (
    <span
      className="inline-flex items-center gap-2 rounded-md border bg-muted/40 px-1.5 py-0.5 font-mono text-[10px]"
      title="What the model actually used during generation (from the tool-call log)"
    >
      {flag(mcp, "MCP")}
      {flag(kb, "KB")}
      {flag(skill, "Skill")}
    </span>
  );
}

function formatTokens(n: number | undefined): string | null {
  if (n === undefined || n === null) return null;
  if (n < 1000) return `${n}`;
  if (n < 1_000_000) return `${(n / 1000).toFixed(1)}k`;
  return `${(n / 1_000_000).toFixed(2)}M`;
}

function UsageBadge({
  usage,
}: {
  usage: NonNullable<Pipeline["notes_usage"]>;
}) {
  const t = useT();
  const subscription = usage.billing_kind === "subscription";
  const inT = formatTokens(usage.input_tokens);
  const outT = formatTokens(usage.output_tokens);
  const cacheRead = formatTokens(usage.cache_read_input_tokens);
  const cacheWrite = formatTokens(usage.cache_creation_input_tokens);

  // Headline: cost for metered, "sub" for subscription. Always followed by
  // in/out tokens when available — that's the bit users actually want to
  // see at a glance.
  const headline = subscription
    ? t("usage.sub")
    : usage.cost_usd !== undefined
      ? usage.cost_usd < 0.01
        ? "<$0.01"
        : `$${usage.cost_usd.toFixed(usage.cost_usd < 1 ? 3 : 2)}`
      : "—";

  const tokenLine = inT && outT ? `${inT} / ${outT}` : (inT ?? outT);

  const tooltipLines = [
    usage.model ? t("usage.tip.model", { value: usage.model }) : null,
    usage.input_tokens !== undefined
      ? t("usage.tip.input", { value: usage.input_tokens.toLocaleString() })
      : null,
    usage.output_tokens !== undefined
      ? t("usage.tip.output", { value: usage.output_tokens.toLocaleString() })
      : null,
    cacheRead ? t("usage.tip.cacheRead", { value: cacheRead }) : null,
    cacheWrite ? t("usage.tip.cacheWrite", { value: cacheWrite }) : null,
    usage.cost_usd !== undefined
      ? t("usage.tip.cost", { value: `$${usage.cost_usd.toFixed(4)}` }) +
        (subscription ? t("usage.tip.costSub") : "")
      : null,
    usage.num_turns ? t("usage.tip.turns", { value: usage.num_turns }) : null,
    usage.duration_ms
      ? t("usage.tip.duration", { value: (usage.duration_ms / 1000).toFixed(1) })
      : null,
    usage.session_id ? t("usage.tip.session", { value: usage.session_id }) : null,
  ].filter((l): l is string => l !== null);

  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-md border bg-muted/40 px-1.5 py-0.5 font-mono text-[10px]"
      title={tooltipLines.join("\n")}
    >
      <span className="uppercase tracking-wider text-muted-foreground">
        {t("settings.ai.claudeCode.usage.title")}
      </span>
      <span className="text-foreground/80">{headline}</span>
      {tokenLine && (
        <span className="text-muted-foreground">· {tokenLine}</span>
      )}
    </span>
  );
}

// Persisted per-user toggle for the Pipeline metadata row. Defaults to shown.
const PIPELINE_VISIBILITY_KEY = "scribe:showPipeline";

export function usePipelineVisibility(): [boolean, (next: boolean) => void] {
  // SSR-safe initial — flip after mount to whatever the user stored.
  const [show, setShow] = useState(true);
  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(PIPELINE_VISIBILITY_KEY);
      if (stored === "false") setShow(false);
    } catch {
      /* localStorage blocked — keep default */
    }
  }, []);
  const update = (next: boolean) => {
    setShow(next);
    try {
      window.localStorage.setItem(PIPELINE_VISIBILITY_KEY, next ? "true" : "false");
    } catch {
      /* ignore */
    }
  };
  return [show, update];
}
