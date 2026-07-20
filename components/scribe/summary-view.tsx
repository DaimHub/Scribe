"use client";

import { useMemo, useState } from "react";
import type { MeetingDetail, MeetingSummary } from "@/lib/scribe-global";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Icon,
  CodeIcon,
  CopyIcon,
  DisketteIcon,
  PenIcon,
} from "@/components/ui/icon";
import { Textarea } from "@/components/ui/textarea";
import { useScribe } from "@/lib/store";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";
import { TemplatePickerButton } from "./template-picker-button";
import { Markdown } from "./markdown";

export function SummaryView({ detail }: { detail: MeetingDetail }) {
  const openHandoff = useScribe((s) => s.openHandoff);
  const openSpeakerPrompt = useScribe((s) => s.openSpeakerPrompt);
  const reportError = useScribe((s) => s.reportError);
  const processing = useScribe((s) => s.processing);
  const [copied, setCopied] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const t = useT();

  const summary = useMemo<MeetingSummary | null>(() => {
    if (!detail.meeting.summary_json) return null;
    try {
      return JSON.parse(detail.meeting.summary_json) as MeetingSummary;
    } catch {
      return null;
    }
  }, [detail.meeting.summary_json]);

  // File-native note (the canonical source). When present, render its Markdown
  // body instead of the DB-derived structured summary.
  const noteBody = detail.note?.body?.trim() || null;

  async function copyText(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      reportError(t("common.copyFailed"));
    }
  }

  async function saveNote() {
    setSaving(true);
    try {
      await window.scribe.meetings.setNoteBody(detail.meeting.id, draft);
      // The note file changed → reindex broadcasts tree:invalidated → the store
      // refetches detail, so noteBody updates to the saved content.
      setEditing(false);
    } catch {
      reportError(t("common.saveFailed"));
    } finally {
      setSaving(false);
    }
  }

  const isBusy =
    processing.kind === "processing" && processing.meetingId === detail.meeting.id;
  const hasTranscript = detail.transcript.length > 0;

  if (noteBody) {
    return (
      <div className="mx-auto flex max-w-3xl flex-col gap-4 px-8 py-6 pb-16">
        <div className="-ml-2 flex items-center gap-1">
          <span className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
            <Icon icon={CodeIcon} className="size-3" />
            .md
          </span>
          {!editing && (
            <>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void copyText(noteBody)}
                className="gap-1.5 text-muted-foreground hover:text-foreground"
              >
                <Icon icon={CopyIcon} className="size-3.5" />
                {copied ? t("summary.copied") : t("summary.copy")}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setDraft(noteBody);
                  setEditing(true);
                }}
                className="gap-1.5 text-muted-foreground hover:text-foreground"
              >
                <Icon icon={PenIcon} className="size-3.5" />
                {t("common.edit")}
              </Button>
            </>
          )}
          {editing && (
            <>
              <Button
                size="sm"
                onClick={() => void saveNote()}
                disabled={saving}
                className="gap-1.5"
              >
                <Icon icon={DisketteIcon} className="size-3.5" />
                {t("common.save")}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setEditing(false)}
                disabled={saving}
              >
                {t("common.cancel")}
              </Button>
            </>
          )}
        </div>
        {editing ? (
          <Textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            className="min-h-[420px] font-mono text-[13px] leading-relaxed"
            spellCheck={false}
          />
        ) : (
          <Markdown className="text-[15px] leading-relaxed text-foreground/95">
            {noteBody}
          </Markdown>
        )}
      </div>
    );
  }

  if (!summary) {
    // The only in-app background phase is transcription (processMeeting's
    // "full" flow); notes are generated externally via the handoff.
    const isGenerating =
      isBusy && processing.kind === "processing" && processing.flow === "full";
    if (isGenerating) {
      return (
        <div className="mx-auto flex max-w-3xl flex-col gap-10 px-8 py-6">
          <section className="flex flex-col gap-3">
            <Skeleton className="h-6 w-40 rounded" />
            <ul className="flex flex-col gap-3">
              {[0, 1, 2, 3].map((i) => (
                <li key={i} className="flex gap-2.5">
                  <Skeleton className="mt-2 size-1.5 shrink-0 rounded-full" />
                  <Skeleton className={cn("h-4 rounded", i % 2 === 0 ? "w-5/6" : "w-2/3")} />
                </li>
              ))}
            </ul>
          </section>
          <section className="flex flex-col gap-3">
            <Skeleton className="h-6 w-24 rounded" />
            <Skeleton className="h-4 w-full rounded" />
            <Skeleton className="h-4 w-full rounded" />
            <Skeleton className="h-4 w-4/5 rounded" />
          </section>
        </div>
      );
    }
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-16 text-center">
        <div className="text-sm font-medium text-muted-foreground">
          {t("summary.empty.title")}
        </div>
        <div className="max-w-sm text-xs text-muted-foreground">
          {hasTranscript
            ? t("summary.empty.generate")
            : t("summary.empty.process")}
        </div>
        <TemplatePickerButton
          currentTemplateId={detail.meeting.notes_template_id}
          hasTranscript={hasTranscript}
          isBusy={isBusy}
          onPick={(templateId) => {
            // Mirror notes-view: notes are generated externally. With a
            // transcript on hand, pin the template and open the handoff.
            // Without one, processMeeting hits diarize, so funnel through the
            // speaker prompt (which ends by opening the handoff itself).
            if (hasTranscript) {
              void (async () => {
                await window.scribe.templates.setMeetingTemplate(
                  detail.meeting.id,
                  templateId,
                );
                openHandoff(detail.meeting.id);
              })();
            } else {
              openSpeakerPrompt(detail.meeting.id, {
                kind: "process",
                templateId,
              });
            }
          }}
        />
      </div>
    );
  }

  const sections = summary.sections ?? [];

  async function onCopy() {
    if (!summary) return;
    const lines: string[] = ["# Executive Summary"];
    for (const b of summary.executive_summary) {
      lines.push(`• ${b.topic}: ${b.detail}`);
    }
    lines.push("", "# Overview", summary.full_summary);
    if (sections.length > 0) {
      lines.push("", "# Details");
      for (const s of sections) {
        lines.push("", `## ${s.title}`, s.content);
      }
    }
    if (summary.decisions.length > 0) {
      lines.push("", "# Decisions");
      for (const d of summary.decisions) lines.push(`• ${d}`);
    }
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      reportError(t("common.copyFailed"));
    }
  }

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-10 px-8 py-6 pb-16">
        <Button
          variant="ghost"
          size="sm"
          onClick={onCopy}
          className="-ml-2 w-fit gap-1.5 text-muted-foreground hover:text-foreground"
        >
          <Icon icon={CopyIcon} className="size-3.5" />
          {copied ? t("summary.copied") : t("summary.copy")}
        </Button>

        {summary.executive_summary.length > 0 && (
          <section className="flex flex-col gap-3">
            <SectionHeading title={t("summary.exec")} />
            <ul className="flex flex-col gap-3">
              {summary.executive_summary.map((b, i) => (
                <li key={i} className="flex gap-2.5">
                  <span className="mt-2 inline-block size-1 shrink-0 rounded-full bg-foreground/60" />
                  <div className="text-sm leading-relaxed">
                    <span className="font-semibold">{b.topic}</span>
                    <span className="text-muted-foreground"> · </span>
                    <Markdown inline className="inline">
                      {b.detail}
                    </Markdown>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section className="flex flex-col gap-3">
          <SectionHeading title={t("summary.overview")} />
          <Markdown className="text-[15px] leading-relaxed text-foreground/95">
            {summary.full_summary}
          </Markdown>
        </section>

        {sections.length > 0 && (
          <section className="flex flex-col gap-5">
            <SectionHeading
              title={t("summary.inDepth")}
              hint={
                sections.length === 1
                  ? t("summary.topicOne", { count: sections.length })
                  : t("summary.topicMany", { count: sections.length })
              }
            />
            <div className="flex flex-col gap-6">
              {sections.map((s, i) => (
                <article
                  key={i}
                  className="flex flex-col gap-2 border-l-2 border-primary/30 pl-4"
                >
                  <h3 className="text-base font-semibold tracking-tight">
                    {s.title}
                  </h3>
                  <Markdown className="text-[14px] leading-relaxed text-foreground/90">
                    {s.content}
                  </Markdown>
                </article>
              ))}
            </div>
          </section>
        )}

        {summary.decisions.length > 0 && (
          <section className="flex flex-col gap-3">
            <SectionHeading title={t("summary.decisions")} />
            <ul className="flex flex-col gap-1.5">
              {summary.decisions.map((d, i) => (
                <li key={i} className="flex gap-2.5 text-sm leading-snug">
                  <span className="mt-1.5 inline-block size-1 shrink-0 rounded-full bg-foreground/60" />
                  <Markdown inline>{d}</Markdown>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
  );
}

function SectionHeading({ title, hint }: { title: string; hint?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
      {hint && (
        <span className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
          {hint}
        </span>
      )}
    </div>
  );
}
