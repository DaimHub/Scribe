"use client";

import { useEffect, useState } from "react";
import type { ClaudeHandoffResult, ClaudeHandoffVariant } from "@/lib/scribe-global";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useT } from "@/lib/i18n";
import { useScribe } from "@/lib/store";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  Copy01Icon,
  SourceCodeIcon,
  TerminalIcon,
  Tick02Icon,
} from "@hugeicons/core-free-icons";

/**
 * Store-owned dialog that builds a copy-paste command to generate a meeting's
 * notes in the user's OWN interactive Claude Code (CLI or desktop app) — where
 * the scribe MCP + KB skills run at full quality — instead of the embedded
 * headless agent. Raised by `openHandoff(meetingId)` from any Generate entry
 * point (and directly when the "Claude copy" provider is active). The command
 * is fetched from the main process (meeting-aware: title, template,
 * participants, language, tags) and re-fetched when the variant changes; the
 * chosen variant is remembered as the provider's default.
 */
export function ClaudeCodeHandoffDialog() {
  const t = useT();
  const meetingId = useScribe((s) => s.handoffMeetingId);
  const closeHandoff = useScribe((s) => s.closeHandoff);
  const open = meetingId !== null;
  const [variant, setVariant] = useState<ClaudeHandoffVariant>("cli");
  const [result, setResult] = useState<ClaudeHandoffResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const runInTerminal = useScribe((s) => s.runInTerminal);
  const reportError = useScribe((s) => s.reportError);
  const [launching, setLaunching] = useState(false);

  // Seed the variant from the persisted provider preference when the dialog
  // opens (best-effort; defaults to "cli").
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void window.scribe.llm
      .getProviderConfig()
      .then((cfg) => {
        if (!cancelled) setVariant(cfg.claude_code_handoff_variant);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (!open || !meetingId) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setCopied(false);
    window.scribe.llm
      .buildClaudeCommand({ meetingId, variant })
      .then((r) => {
        if (!cancelled) setResult(r);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, variant, meetingId]);

  function pickVariant(v: ClaudeHandoffVariant) {
    setVariant(v);
    // Remember the preference so the provider + next handoff default to it.
    void window.scribe.llm.setClaudeCodeHandoffConfig({ variant: v }).catch(() => undefined);
  }

  async function copy() {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result.command);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // clipboard unavailable — the user can still select the text manually
    }
  }

  // Run the CLI handoff command in Scribe's embedded terminal (reliable, no OS
  // permissions). Fetch the CLI form explicitly so it works regardless of which
  // variant is selected for the copy/preview.
  async function runInScribeTerminal() {
    if (!meetingId) return;
    try {
      const { command } = await window.scribe.llm.buildClaudeCommand({
        meetingId,
        variant: "cli",
      });
      runInTerminal(command);
      closeHandoff();
    } catch (e: unknown) {
      reportError(e instanceof Error ? e.message : String(e));
    }
  }

  async function openClaudeDesktop() {
    if (!meetingId) return;
    setLaunching(true);
    setTimeout(() => setLaunching(false), 4000);
    const r = await window.scribe.llm.openClaudeDeepLink({ meetingId });
    if (!r.ok) reportError(r.error ?? "Claude launch failed");
  }

  const hint =
    variant === "cli" ? t("claudeCode.hintCli") : t("claudeCode.hintDesktop");

  return (
    <Dialog open={open} onOpenChange={(o: boolean) => !o && closeHandoff()}>
      <DialogContent className="w-[640px] max-w-[92vw]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <HugeiconsIcon icon={SourceCodeIcon} className="size-4" />
            {t("claudeCode.title")}
          </DialogTitle>
          <DialogDescription>{t("claudeCode.desc")}</DialogDescription>
        </DialogHeader>

        <div className="flex gap-1.5">
          {(["cli", "desktop"] as const).map((v) => (
            <Button
              key={v}
              size="sm"
              variant={variant === v ? "default" : "outline"}
              onClick={() => pickVariant(v)}
            >
              {v === "cli"
                ? t("claudeCode.variantCli")
                : t("claudeCode.variantDesktop")}
            </Button>
          ))}
        </div>

        <div className="relative rounded-md border bg-muted/40">
          <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words p-3 pr-12 font-mono text-[11px] leading-relaxed">
            {loading
              ? t("claudeCode.loading")
              : error
                ? error
                : (result?.command ?? "")}
          </pre>
          <Button
            size="icon-sm"
            variant="ghost"
            className="absolute right-2 top-2"
            disabled={!result || loading}
            onClick={() => void copy()}
            aria-label={t("claudeCode.copy")}
            title={copied ? t("claudeCode.copied") : t("claudeCode.copy")}
          >
            <HugeiconsIcon
              icon={copied ? Tick02Icon : Copy01Icon}
              className="size-3.5"
            />
          </Button>
        </div>

        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap gap-1.5">
            <Button
              size="sm"
              className="gap-1.5"
              disabled={!result || loading}
              onClick={() => void runInScribeTerminal()}
            >
              <HugeiconsIcon icon={TerminalIcon} className="size-3.5" />
              {t("claudeCode.runInTerminal")}
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="gap-1.5"
              disabled={!result || loading}
              onClick={() => void openClaudeDesktop()}
            >
              <HugeiconsIcon icon={SourceCodeIcon} className="size-3.5" />
              {t("claudeCode.openClaudeApp")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="gap-1.5"
              disabled={!result || loading}
              onClick={() => void copy()}
            >
              <HugeiconsIcon
                icon={copied ? Tick02Icon : Copy01Icon}
                className="size-3.5"
              />
              {copied ? t("claudeCode.copied") : t("claudeCode.copy")}
            </Button>
          </div>
          {launching && (
            <p className="text-[11px] text-muted-foreground">
              {t("claudeCode.launching")}
            </p>
          )}
        </div>

        <div className="flex flex-col gap-1">
          <p className="text-[11px] text-muted-foreground">{hint}</p>
          {variant === "desktop" && result?.kbPath && (
            <p className="break-all font-mono text-[10px] text-muted-foreground">
              {result.kbPath}
            </p>
          )}
          <p className="text-[11px] text-muted-foreground">
            {t("claudeCode.afterRun")}
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
}
