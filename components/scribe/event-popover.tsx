"use client";

import { useState } from "react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import type { CalendarEventRow, MeetDocAttachment } from "@/lib/scribe-global";
import { useScribe } from "@/lib/store";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import {
  Icon,
  CalendarIcon,
  LinkIcon,
  MapPointIcon,
  PenIcon,
  RestartIcon,
  SquareArrowRightUpIcon,
  UsersGroupRoundedIcon,
  VideocameraIcon,
} from "@/components/ui/icon";

interface EventPopoverProps {
  event: CalendarEventRow;
  /** The element that opens the popover when clicked. */
  children: React.ReactNode;
  /** Side relative to the trigger. */
  side?: "top" | "bottom" | "left" | "right";
}

export function EventPopover({
  event,
  children,
  side = "bottom",
}: EventPopoverProps) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={(props) => <button type="button" {...props} />}
        className="block w-full text-left"
      >
        {children}
      </PopoverTrigger>
      <PopoverContent
        side={side}
        sideOffset={6}
        className="w-[360px] max-w-[92vw] p-0"
      >
        <EventDetail event={event} onClose={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}

function EventDetail({
  event,
  onClose,
}: {
  event: CalendarEventRow;
  onClose: () => void;
}) {
  const selectMeeting = useScribe((s) => s.selectMeeting);
  const setActiveSection = useScribe((s) => s.setActiveSection);
  const loadTree = useScribe((s) => s.loadTree);
  const reportError = useScribe((s) => s.reportError);
  const t = useT();

  const [meetImporting, setMeetImporting] = useState(false);
  const [docs, setDocs] = useState<MeetDocAttachment[] | null>(null);
  const [loadingDocs, setLoadingDocs] = useState(false);
  const attendees = parseAttendees(event.attendees_json);
  const isLinked = !!event.meeting_id;

  async function importResult(res: { meetingId: string }) {
    await loadTree();
    setActiveSection("meetings");
    await selectMeeting(res.meetingId);
    onClose();
  }

  async function fetchMeetTranscript() {
    const code = event.hangout_link?.match(
      /meet\.google\.com\/([a-z]+-[a-z]+-[a-z]+)/i,
    )?.[1];
    if (!code) {
      reportError(t("meet.noCode"));
      return;
    }
    setMeetImporting(true);
    try {
      const res = await window.scribe.meet.importByMeetingCode({
        meetingCode: code,
        accountId: event.account_id,
        nearMs: event.start_at_ms,
        title: event.title,
      });
      await importResult(res);
    } catch (err) {
      // The Meet API only exposes conferences the account actually attended.
      // When it can't, fall back to the Gemini notes Doc attached to the event
      // (shared with invitees via Drive). Show the attachments; only surface
      // the original error if there are none to fall back to.
      const found = await loadEventDocs();
      if (!found) reportError(err instanceof Error ? err.message : String(err));
    } finally {
      setMeetImporting(false);
    }
  }

  async function loadEventDocs(): Promise<boolean> {
    setLoadingDocs(true);
    try {
      const res = await window.scribe.meet.listEventDocs({
        sourceEventId: event.source_event_id,
        accountId: event.account_id,
      });
      setDocs(res.attachments);
      return res.attachments.length > 0;
    } catch {
      setDocs([]);
      return false;
    } finally {
      setLoadingDocs(false);
    }
  }

  async function importFromDoc(fileId: string) {
    setMeetImporting(true);
    try {
      const res = await window.scribe.meet.importFromDoc({
        sourceEventId: event.source_event_id,
        fileId,
        accountId: event.account_id,
        title: event.title,
      });
      await importResult(res);
    } catch (err) {
      reportError(err instanceof Error ? err.message : String(err));
    } finally {
      setMeetImporting(false);
    }
  }

  return (
    <div className="flex flex-col">
      <header className="flex flex-col gap-1.5 border-b px-4 py-3">
        <div className="flex items-start gap-2">
          <h3 className="flex-1 text-[14px] font-semibold leading-tight">
            {event.title}
          </h3>
          {isLinked && (
            <Badge
              variant="outline"
              className={cn(
                "shrink-0 border-emerald-500/30 bg-emerald-500/10 text-emerald-700",
                "dark:text-emerald-400",
              )}
            >
              <Icon icon={PenIcon} className="size-2.5" />
              {t("status.recorded")}
            </Badge>
          )}
        </div>
        <div className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
          <Icon icon={CalendarIcon} className="size-3" />
          {formatEventWhen(event)}
        </div>
      </header>

      <div className="flex flex-col gap-3 px-4 py-3 text-[12.5px]">
        {event.location && (
          <Row icon={MapPointIcon}>
            <span className="leading-snug">{event.location}</span>
          </Row>
        )}
        {event.hangout_link && (
          <Row icon={LinkIcon}>
            <a
              href={event.hangout_link}
              target="_blank"
              rel="noreferrer"
              className="truncate text-primary hover:underline"
            >
              {prettyMeetUrl(event.hangout_link)}
            </a>
          </Row>
        )}
        {attendees.length > 0 && (
          <Row icon={UsersGroupRoundedIcon}>
            <div className="flex flex-wrap gap-1">
              {attendees.slice(0, 6).map((a, i) => (
                <Badge
                  key={i}
                  variant="secondary"
                  className="font-medium"
                  title={a.email}
                >
                  {a.displayName ?? a.email.split("@")[0]}
                </Badge>
              ))}
              {attendees.length > 6 && (
                <span className="self-center text-[11px] text-muted-foreground">
                  {t("common.plusMore", { count: attendees.length - 6 })}
                </span>
              )}
            </div>
          </Row>
        )}
        {event.description && (
          <Row>
            <p className="line-clamp-4 whitespace-pre-line leading-snug text-foreground/80">
              {event.description}
            </p>
          </Row>
        )}
        {loadingDocs && (
          <p className="text-[11px] text-muted-foreground">
            {t("meet.lookingDocs")}
          </p>
        )}
        {docs && docs.length > 0 && (
          <div className="flex flex-col gap-1 rounded-md border bg-muted/30 p-2">
            <p className="px-1 text-[11px] font-medium text-muted-foreground">
              {t("meet.docsFallback")}
            </p>
            {docs.map((d) => (
              <button
                key={d.fileId}
                type="button"
                disabled={meetImporting}
                onClick={() => void importFromDoc(d.fileId)}
                className={cn(
                  "flex items-center gap-2 rounded px-2 py-1.5 text-left text-[12px]",
                  "hover:bg-accent disabled:opacity-50",
                )}
              >
                <Icon
                  icon={meetImporting ? RestartIcon : VideocameraIcon}
                  className={cn(
                    "size-3.5 shrink-0",
                    meetImporting && "animate-spin",
                  )}
                />
                <span className="flex-1 truncate">{d.title}</span>
                {d.entryCount != null && (
                  <span className="shrink-0 text-[11px] text-muted-foreground">
                    {t("meet.docLines", { count: d.entryCount })}
                  </span>
                )}
                {d.looksLikeTranscript && (
                  <Badge variant="secondary" className="shrink-0">
                    {t("meet.transcriptBadge")}
                  </Badge>
                )}
              </button>
            ))}
          </div>
        )}
        {docs && docs.length === 0 && !loadingDocs && (
          <p className="text-[11px] text-muted-foreground">
            {t("meet.docsNone")}
          </p>
        )}
      </div>

      <footer className="flex items-center gap-2 border-t bg-muted/30 px-4 py-2.5">
        {isLinked ? (
          <Button
            size="sm"
            className="flex-1 gap-1.5"
            onClick={() => {
              setActiveSection("meetings");
              void selectMeeting(event.meeting_id!);
              onClose();
            }}
          >
            <Icon icon={PenIcon} className="size-3.5" />
            {t("eventPopover.openNotes")}
          </Button>
        ) : event.hangout_link ? (
          <Button
            size="sm"
            variant="outline"
            className="flex-1 gap-1.5"
            disabled={meetImporting}
            onClick={() => void fetchMeetTranscript()}
          >
            <Icon
              icon={meetImporting ? RestartIcon : VideocameraIcon}
              className={cn("size-3.5", meetImporting && "animate-spin")}
            />
            {meetImporting ? t("meet.fetching") : t("meet.fetchTranscript")}
          </Button>
        ) : (
          <span className="flex-1 text-[11px] text-muted-foreground">
            {t("eventPopover.noRecording")}
          </span>
        )}
        {event.hangout_link && (
          <Button
            size="sm"
            variant="outline"
            className="gap-1.5"
            nativeButton={false}
            render={
              <a
                href={event.hangout_link}
                target="_blank"
                rel="noreferrer"
              />
            }
          >
            <Icon icon={SquareArrowRightUpIcon} className="size-3" />
            {t("event.join")}
          </Button>
        )}
      </footer>
    </div>
  );
}

function Row({
  icon,
  children,
}: {
  icon?: typeof CalendarIcon;
  children: React.ReactNode;
}) {
  return (
    <div className="flex gap-2">
      <div className="mt-0.5 w-3.5 shrink-0">
        {icon && (
          <Icon
            icon={icon}
            className="size-3.5 text-muted-foreground"
          />
        )}
      </div>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

function parseAttendees(
  json: string | null,
): Array<{ email: string; displayName?: string; responseStatus?: string }> {
  if (!json) return [];
  try {
    return JSON.parse(json) as Array<{
      email: string;
      displayName?: string;
      responseStatus?: string;
    }>;
  } catch {
    return [];
  }
}

function formatEventWhen(ev: CalendarEventRow): string {
  const start = new Date(ev.start_at_ms);
  const end = new Date(ev.end_at_ms);
  const date = start.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
  const fmt = (d: Date) =>
    d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  return `${date} · ${fmt(start)}–${fmt(end)}`;
}

function prettyMeetUrl(url: string): string {
  try {
    const u = new URL(url);
    return `${u.hostname}${u.pathname}`.replace(/^www\./, "");
  } catch {
    return url;
  }
}
