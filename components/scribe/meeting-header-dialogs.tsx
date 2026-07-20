"use client";

import { useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Icon, StarsIcon } from "@/components/ui/icon";
import { useScribe, type SpeakerPromptFlow } from "@/lib/store";
import { useT, type TranslateFn } from "@/lib/i18n";
import { useTemplatesList } from "@/lib/use-templates-list";
import { TemplateMenuItems } from "./template-menu-items";

function flowLabels(
  flow: SpeakerPromptFlow | null,
  t: TranslateFn,
): {
  title: string;
  description: string;
  confirm: string;
} {
  // All three flows share the same input — only the framing changes. Process
  // and Transcribe land users here BEFORE any transcript exists so the copy
  // gently explains what's about to run; Re-diarize lands AFTER a pass and
  // points at correcting a wrong count.
  switch (flow?.kind) {
    case "transcribe":
      return {
        title: t("header.flow.transcribe.title"),
        description: t("header.flow.transcribe.desc"),
        confirm: t("pipeline.transcribe"),
      };
    case "rediarize":
      return {
        title: t("header.flow.rediarize.title"),
        description: t("header.flow.rediarize.desc"),
        confirm: t("header.flow.rediarize.confirm"),
      };
    case "process":
    default:
      return {
        title: t("header.process"),
        description: t("header.flow.process.desc"),
        confirm: t("header.flow.process.confirm"),
      };
  }
}

/**
 * Self-contained speaker prompt — reads state and dispatches actions from
 * the store directly so any view (transcript empty state, notes view, etc.)
 * can raise it via openSpeakerPrompt(...). Lives in the meeting-header so
 * the templates list is colocated, but the dialog itself doesn't depend on
 * header-local state.
 */
export function SpeakerPromptDialog() {
  const speakerPrompt = useScribe((s) => s.speakerPrompt);
  const t = useT();
  const setSpeakerPromptCount = useScribe((s) => s.setSpeakerPromptCount);
  const closeSpeakerPrompt = useScribe((s) => s.closeSpeakerPrompt);
  const detail = useScribe((s) => s.detail);
  const processMeeting = useScribe((s) => s.processMeeting);
  const transcribe = useScribe((s) => s.transcribe);
  const rediarize = useScribe((s) => s.rediarize);
  const { templates, defaultId } = useTemplatesList();
  // Name the fallback so "Default" is a concrete choice, not a mystery —
  // the "" entry means "whatever the global default currently is" (no
  // per-meeting pin). base-ui's SelectValue resolves the trigger label
  // through the Root `items` prop, so the list is built once here.
  const defaultTemplateName =
    templates?.find((tpl) => tpl.id === defaultId)?.name ?? null;
  const templateItems = [
    {
      value: "",
      label: defaultTemplateName
        ? `${t("header.dialog.templateDefault")} (${defaultTemplateName})`
        : t("header.dialog.templateDefault"),
    },
    ...(templates ?? []).map((tpl) => ({ value: tpl.id, label: tpl.name })),
  ];

  // Process flow needs a template — prefill from the meeting's current
  // template if the trigger didn't supply one (empty-state buttons in
  // transcript/notes/summary views don't pre-pick).
  const initialTemplateId =
    speakerPrompt.flow?.kind === "process"
      ? speakerPrompt.flow.templateId
      : undefined;
  const [chosenTemplate, setChosenTemplate] = useState<string | undefined>(
    initialTemplateId,
  );
  // Reset chosenTemplate whenever the dialog opens against a fresh flow.
  const [lastFlowKey, setLastFlowKey] = useState<string>("");
  const flowKey =
    speakerPrompt.flow?.kind === "process"
      ? `process:${speakerPrompt.flow.templateId ?? ""}:${speakerPrompt.meetingId ?? ""}`
      : `${speakerPrompt.flow?.kind ?? "none"}:${speakerPrompt.meetingId ?? ""}`;
  if (lastFlowKey !== flowKey) {
    setLastFlowKey(flowKey);
    setChosenTemplate(initialTemplateId ?? detail?.meeting.notes_template_id ?? undefined);
  }

  if (!speakerPrompt.open || !speakerPrompt.flow || !speakerPrompt.meetingId) {
    return (
      <Dialog open={false} onOpenChange={() => undefined}>
        <DialogContent />
      </Dialog>
    );
  }

  const flow = speakerPrompt.flow;
  const meetingId = speakerPrompt.meetingId;
  const sanitize = (v: string) => v.replace(/[^0-9]/g, "").slice(0, 2);
  const labels = flowLabels(flow, t);
  const showTemplatePicker =
    flow.kind === "process" && flow.templateId === undefined;

  const handleConfirm = async () => {
    const n = parseInt(speakerPrompt.count, 10);
    const numSpeakers = Number.isFinite(n) && n > 0 ? n : undefined;
    closeSpeakerPrompt();
    if (flow.kind === "process") {
      const templateId = flow.templateId ?? chosenTemplate;
      if (templateId) {
        await persistAndRun(meetingId, templateId, () =>
          processMeeting(meetingId, numSpeakers),
        );
      } else {
        await processMeeting(meetingId, numSpeakers);
      }
    } else if (flow.kind === "transcribe") {
      await transcribe(meetingId, numSpeakers);
    } else {
      await rediarize(meetingId, numSpeakers);
    }
  };

  return (
    <Dialog
      open={speakerPrompt.open}
      onOpenChange={(v) => {
        if (!v) closeSpeakerPrompt();
      }}
    >
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{labels.title}</DialogTitle>
          <DialogDescription>{labels.description}</DialogDescription>
        </DialogHeader>
        {showTemplatePicker && (
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="speaker-prompt-template"
              className="text-xs font-medium text-muted-foreground"
            >
              {t("header.dialog.template")}
            </label>
            <Select
              value={chosenTemplate ?? ""}
              onValueChange={(v) => setChosenTemplate(v || undefined)}
              items={templateItems}
            >
              <SelectTrigger
                id="speaker-prompt-template"
                size="sm"
                className="w-full"
              >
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
        )}
        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="speaker-count"
            className="text-xs font-medium text-muted-foreground"
          >
            {t("header.dialog.speakerCount")}
            {detail && detail.speakers.length > 0 && (
              <span className="ml-1 opacity-70">
                {t("header.dialog.detected", { count: detail.speakers.length })}
              </span>
            )}
          </label>
          <Input
            id="speaker-count"
            inputMode="numeric"
            pattern="[0-9]*"
            placeholder={t("header.dialog.speakerCountPlaceholder")}
            value={speakerPrompt.count}
            onChange={(e) => setSpeakerPromptCount(sanitize(e.target.value))}
            onKeyDown={(e) => {
              if (e.key === "Enter") void handleConfirm();
            }}
            autoFocus
            aria-label={t("header.dialog.speakerCount")}
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => closeSpeakerPrompt()}>
            {t("common.cancel")}
          </Button>
          <Button
            onClick={() => void handleConfirm()}
            className="gap-1.5"
          >
            <Icon icon={StarsIcon} className="size-3.5" />
            {labels.confirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Persists the picked template on the meeting and then triggers the
 *  caller-supplied action (process / open handoff). Centralizing this keeps
 *  the picker → action sequence atomic from the UI's perspective. */
export async function persistAndRun(
  meetingId: string,
  templateId: string,
  run: () => Promise<void> | void,
): Promise<void> {
  await window.scribe.templates.setMeetingTemplate(meetingId, templateId);
  await run();
}

/** Submenu item: shows the templates list with the currently-active
 *  template ticked. Click on a template = save + invoke the supplied
 *  callback (which processes the meeting or opens the handoff). Used inside
 *  the meeting header's actions dropdown. Falls back to a plain item if the
 *  templates list hasn't loaded yet, so the menu stays responsive. */
export function ProcessSubmenu({
  currentTemplateId,
  label,
  disabled,
  onPick,
}: {
  currentTemplateId: string | null;
  label: string;
  disabled: boolean;
  onPick: (templateId: string) => void;
}) {
  const { templates, defaultId } = useTemplatesList();
  const openSettingsSection = useScribe((s) => s.openSettingsSection);
  if (!templates) {
    return (
      <DropdownMenuItem
        disabled={disabled}
        onClick={() => onPick(currentTemplateId ?? defaultId)}
      >
        {label}
      </DropdownMenuItem>
    );
  }
  const selectedId = currentTemplateId ?? defaultId;
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger disabled={disabled}>
        {label}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent>
        <TemplateMenuItems
          templates={templates}
          selectedId={selectedId}
          defaultId={defaultId}
          onPick={onPick}
          onManage={() => openSettingsSection("templates")}
        />
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}
