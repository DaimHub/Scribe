"use client";

import { useMemo, useState } from "react";
import { useScribe, formatDuration } from "@/lib/store";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  ArrowRight01Icon,
  MoreHorizontalIcon,
} from "@hugeicons/core-free-icons";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { MeetingRow, MeetingStatus } from "@/lib/scribe-global";

const STATUS_DOT: Record<MeetingStatus, string> = {
  recording: "bg-red-500 animate-pulse",
  recorded: "bg-amber-500",
  transcribing: "bg-blue-500 animate-pulse",
  transcribed: "bg-blue-500",
  diarized: "bg-blue-500",
  done: "bg-emerald-500",
  error: "bg-destructive",
};

function MeetingRowItem({ meeting }: { meeting: MeetingRow }) {
  const selectedId = useScribe((s) => s.selectedId);
  const selectMeeting = useScribe((s) => s.selectMeeting);
  const setPinned = useScribe((s) => s.setPinned);
  const deleteMeeting = useScribe((s) => s.deleteMeeting);
  const tagPairs = useScribe((s) => s.meetingTagPairs);
  const allTags = useScribe((s) => s.allTags);
  const t = useT();
  const isSelected = selectedId === meeting.id;

  const tagDots = useMemo(() => {
    const ids = tagPairs
      .filter((p) => p.meeting_id === meeting.id)
      .map((p) => p.tag_id);
    const byId = new Map(allTags.map((tag) => [tag.id, tag]));
    return ids
      .map((id) => byId.get(id)?.color ?? null)
      .filter((c): c is string => !!c)
      .slice(0, 3);
  }, [meeting.id, tagPairs, allTags]);

  return (
    <div
      onClick={() => void selectMeeting(meeting.id)}
      className={cn(
        "group flex cursor-default items-center gap-1.5 rounded-md px-2 py-1 text-sm transition-colors",
        isSelected ? "bg-card" : "hover:bg-card/60",
      )}
    >
      <span
        className={cn(
          "inline-block size-1.5 shrink-0 rounded-full",
          STATUS_DOT[meeting.status],
        )}
      />
      {tagDots.map((c, i) => (
        <span
          key={i}
          className="inline-block size-1.5 shrink-0 rounded-full"
          style={{ background: c }}
        />
      ))}
      <span className="flex-1 truncate font-medium">{meeting.title}</span>
      {meeting.duration_ms != null && (
        <span className="shrink-0 font-mono text-[10px] tabular-nums text-muted-foreground opacity-0 group-hover:opacity-100">
          {formatDuration(meeting.duration_ms)}
        </span>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger
          onClick={(e) => e.stopPropagation()}
          className="inline-flex size-5 shrink-0 items-center justify-center rounded text-muted-foreground opacity-0 transition-opacity hover:bg-accent group-hover:opacity-100 data-[state=open]:opacity-100"
        >
          <HugeiconsIcon icon={MoreHorizontalIcon} className="size-3.5" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48">
          <DropdownMenuItem
            onClick={() => void setPinned(meeting.id, !meeting.pinned)}
          >
            {meeting.pinned ? t("tree.unpin") : t("tree.pinToTop")}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            variant="destructive"
            onClick={() => {
              if (
                window.confirm(
                  t("tree.deleteMeetingConfirm", { name: meeting.title }),
                )
              ) {
                void deleteMeeting(meeting.id);
              }
            }}
          >
            {t("tree.deleteMeeting")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

/**
 * The meeting list, organized by the single KB structure: Team (company) and
 * Personal (private) sections — replacing the folder tree. Honors the active
 * tag filter; most-recent first within each section.
 */
export function MeetingSections() {
  const meetings = useScribe((s) => s.meetings);
  const activeTagId = useScribe((s) => s.activeTagId);
  const tagPairs = useScribe((s) => s.meetingTagPairs);
  const t = useT();
  const [open, setOpen] = useState({ company: true, personal: true });

  const filtered = useMemo(() => {
    let ms = meetings;
    if (activeTagId) {
      const ids = new Set(
        tagPairs.filter((p) => p.tag_id === activeTagId).map((p) => p.meeting_id),
      );
      ms = ms.filter((m) => ids.has(m.id));
    }
    return [...ms].sort((a, b) => b.started_at_ms - a.started_at_ms);
  }, [meetings, activeTagId, tagPairs]);

  const company = filtered.filter((m) => m.visibility === "company");
  const personal = filtered.filter((m) => m.visibility !== "company");

  const section = (
    key: "company" | "personal",
    label: string,
    items: MeetingRow[],
  ) => (
    <div className="flex flex-col">
      <button
        type="button"
        onClick={() => setOpen((o) => ({ ...o, [key]: !o[key] }))}
        aria-expanded={open[key]}
        className="group flex items-center gap-1 px-3 py-1.5 text-left text-[11px] font-medium uppercase tracking-wider text-sidebar-foreground/55 transition-colors hover:text-sidebar-foreground/80"
      >
        <HugeiconsIcon
          icon={ArrowRight01Icon}
          className={cn(
            "size-3 shrink-0 transition-transform",
            open[key] && "rotate-90",
          )}
        />
        {label}
        <span className="ml-1 font-normal text-sidebar-foreground/35">
          {items.length}
        </span>
      </button>
      {open[key] && (
        <div className="flex flex-col px-2">
          {items.map((m) => (
            <MeetingRowItem key={m.id} meeting={m} />
          ))}
        </div>
      )}
    </div>
  );

  return (
    <div className="flex flex-col gap-1 pb-2">
      {section("company", t("kbSection.company"), company)}
      {section("personal", t("kbSection.personal"), personal)}
    </div>
  );
}
