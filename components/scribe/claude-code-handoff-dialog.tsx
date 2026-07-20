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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useT } from "@/lib/i18n";
import { useScribe } from "@/lib/store";
import { useTemplatesList } from "@/lib/use-templates-list";
import {
  Icon,
  CodeIcon,
  CodeSquareIcon,
  CopyIcon,
  Tick02Icon,
} from "@/components/ui/icon";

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
  // null = no explicit pick yet — the backend resolves the meeting's stored
  // template (or the global default) and reports which one it used; the
  // select then displays that resolution without a redundant rebuild.
  const [templateId, setTemplateId] = useState<string | null>(null);
  // Drop any template pick left over from a previous meeting so each handoff
  // starts from THAT meeting's stored template (render-time sync pattern).
  const [lastMeetingId, setLastMeetingId] = useState<string | null>(null);
  if (meetingId !== lastMeetingId) {
    setLastMeetingId(meetingId);
    setTemplateId(null);
  }
  const { templates } = useTemplatesList();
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
      .buildClaudeCommand({ meetingId, variant, templateId })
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
  }, [open, variant, meetingId, templateId]);

  function pickVariant(v: ClaudeHandoffVariant) {
    setVariant(v);
    // Remember the preference so the provider + next handoff default to it.
    void window.scribe.llm.setClaudeCodeHandoffConfig({ variant: v }).catch(() => undefined);
  }

  // The template the preview was built with — an explicit pick, or whatever
  // the backend resolved (meeting's stored template / global default).
  const effectiveTemplateId = templateId ?? result?.templateId ?? null;

  // base-ui's SelectValue resolves the trigger label through the Root `items`
  // prop — without it the trigger shows the raw id ("builtin:standup").
  const templateItems = (templates ?? []).map((tpl) => ({
    value: tpl.id,
    label: tpl.name,
  }));

  // Persist the shown template on the meeting when the user ACTS (copy / run /
  // launch) — same choice-bound-to-action contract as persistAndRun in the
  // in-app pickers. Browsing templates in the select alone persists nothing.
  async function persistTemplate() {
    if (!meetingId || !effectiveTemplateId) return;
    try {
      await window.scribe.templates.setMeetingTemplate(
        meetingId,
        effectiveTemplateId,
      );
    } catch {
      // non-fatal: the handoff still carries the template inside the prompt
    }
  }

  async function copy() {
    if (!result) return;
    try {
      await navigator.clipboard.writeText(result.command);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
      void persistTemplate();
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
        templateId: effectiveTemplateId,
      });
      await persistTemplate();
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
    void persistTemplate();
    const r = await window.scribe.llm.openClaudeDeepLink({
      meetingId,
      templateId: effectiveTemplateId,
    });
    if (!r.ok) reportError(r.error ?? "Claude launch failed");
  }

  const hint =
    variant === "cli" ? t("claudeCode.hintCli") : t("claudeCode.hintDesktop");

  return (
    <Dialog open={open} onOpenChange={(o: boolean) => !o && closeHandoff()}>
      <DialogContent className="w-[640px] max-w-[92vw]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Icon icon={CodeIcon} className="size-4" />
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

        {/* Template picker — the handoff prompt embeds the template's full
            instructions, so the choice matters as much as it does in-app.
            Seeded from the backend's resolution; changing it rebuilds the
            preview live. */}
        <div className="flex items-center gap-2">
          <label
            htmlFor="handoff-template"
            className="shrink-0 text-xs font-medium text-muted-foreground"
          >
            {t("header.dialog.template")}
          </label>
          <Select
            value={effectiveTemplateId ?? ""}
            onValueChange={(v) => v && setTemplateId(v)}
            disabled={!templates || !result}
            items={templateItems}
          >
            <SelectTrigger id="handoff-template" size="sm" className="flex-1">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {templateItems.map((it) => (
                <SelectItem key={it.value} value={it.value}>
                  {it.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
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
            <Icon
              icon={copied ? Tick02Icon : CopyIcon}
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
              <Icon icon={CodeSquareIcon} className="size-3.5" />
              {t("claudeCode.runInTerminal")}
            </Button>
            <Button
              size="sm"
              variant="outline"
              className="gap-1.5"
              disabled={!result || loading}
              onClick={() => void openClaudeDesktop()}
            >
              <Icon icon={CodeIcon} className="size-3.5" />
              {t("claudeCode.openClaudeApp")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              className="gap-1.5"
              disabled={!result || loading}
              onClick={() => void copy()}
            >
              <Icon
                icon={copied ? Tick02Icon : CopyIcon}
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
