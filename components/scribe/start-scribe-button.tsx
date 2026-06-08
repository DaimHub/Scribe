"use client";

import { useScribe } from "@/lib/store";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  FlashIcon,
  Folder01Icon,
  RecordIcon,
  Video01Icon,
} from "@hugeicons/core-free-icons";
import { useT } from "@/lib/i18n";

/**
 * Compact Start/Stop Scribe button used in the top bar.
 *
 * When a calendar event is happening right now, the label switches to
 * "Start for <event>" (truncated). A tooltip shows the full context.
 */
export function StartScribeButton() {
  const startRecording = useScribe((s) => s.startRecording);
  const stopRecording = useScribe((s) => s.stopRecording);
  const recording = useScribe((s) => s.recording);
  const activeEvent = useScribe((s) => s.activeCalendarEvent);
  const transcriptionMode = useScribe((s) => s.transcriptionMode);
  const setActiveSection = useScribe((s) => s.setActiveSection);
  const kbConfigured = useScribe((s) => s.kbConfigured);
  const chooseKbFolder = useScribe((s) => s.chooseKbFolder);
  const t = useT();

  const isRecording = recording.kind === "recording";
  const isStarting = recording.kind === "starting";
  const isStopping = recording.kind === "stopping";
  const isBusy = isStarting || isStopping;

  const label = isRecording
    ? t("recording.stop")
    : isStarting
      ? t("recording.startingEllipsis")
      : isStopping
        ? t("recording.stoppingEllipsis")
        : activeEvent
          ? t("recording.startEvent", {
              title: truncate(activeEvent.title, 16),
            })
          : t("recording.start");

  // While recording / busy: a plain Stop (or in-flight) button, no prompt.
  if (isRecording || isBusy) {
    return (
      <Button
        size="sm"
        variant={isRecording ? "destructive" : "default"}
        className={cn("h-8 gap-1.5 [-webkit-app-region:no-drag]")}
        onClick={() => {
          if (isRecording) void stopRecording();
        }}
        disabled={isBusy}
      >
        <HugeiconsIcon
          icon={isRecording ? RecordIcon : FlashIcon}
          className={cn("size-3.5", isRecording && "animate-pulse")}
        />
        {label}
      </Button>
    );
  }

  // KB gate: with no KB folder set, recording (and Meet import) have nowhere to
  // write notes. Surface the folder picker as the primary action instead.
  if (!kbConfigured) {
    return (
      <Button
        size="sm"
        variant="outline"
        className="h-8 gap-1.5 [-webkit-app-region:no-drag]"
        onClick={() => void chooseKbFolder()}
      >
        <HugeiconsIcon icon={Folder01Icon} className="size-3.5" />
        {t("kbGate.chooseFolder")}
      </Button>
    );
  }

  // Online transcription mode: the primary action isn't a local recording —
  // it's importing a Google Meet transcript, which lives in the calendar view
  // (events + the "Import from Meet" dialog). Route the user there.
  if (transcriptionMode === "online") {
    return (
      <Button
        size="sm"
        className="h-8 gap-1.5 [-webkit-app-region:no-drag]"
        onClick={() => setActiveSection("calendar")}
      >
        <HugeiconsIcon icon={Video01Icon} className="size-3.5" />
        {t("recording.importMeet")}
      </Button>
    );
  }

  // Idle: starting prompts Team vs Personal (sets the new meeting's visibility);
  // the calendar event, if any, is still auto-linked on stop.
  const startMenu = (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn(
          buttonVariants({ size: "sm" }),
          "h-8 gap-1.5 [-webkit-app-region:no-drag]",
        )}
      >
        <HugeiconsIcon icon={FlashIcon} className="size-3.5" />
        {label}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        <div className="px-2 py-1.5 text-[10px] uppercase tracking-wider text-muted-foreground">
          {t("recording.chooseVisibility")}
        </div>
        <DropdownMenuItem
          onClick={() => void startRecording({ visibility: "company" })}
        >
          {t("kbSection.company")}
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={() => void startRecording({ visibility: "personal" })}
        >
          {t("kbSection.personal")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  if (!activeEvent) return startMenu;

  return (
    <Tooltip>
      <TooltipTrigger render={(props) => <span {...props}>{startMenu}</span>} />
      <TooltipContent side="bottom">
        {t("recording.linkedTooltip", {
          title: activeEvent.title,
          minutes: minutesAgo(activeEvent.start_at_ms),
        })}
      </TooltipContent>
    </Tooltip>
  );
}

function truncate(s: string, max: number): string {
  return s.length <= max ? s : `${s.slice(0, max - 1)}…`;
}

function minutesAgo(ms: number): number {
  return Math.max(0, Math.round((Date.now() - ms) / 60_000));
}
