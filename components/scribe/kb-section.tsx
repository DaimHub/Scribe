"use client";

import { useEffect, useState } from "react";
import { useScribe } from "@/lib/store";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  ArrowRight01Icon,
  FolderLibraryIcon,
} from "@hugeicons/core-free-icons";
import type { KbEntry } from "@/lib/scribe-global";

/**
 * Sidebar browser for the git-backed knowledge base: the two sections
 * (company = synced/shared, private = local) and their contents — meeting
 * notes (click to open the meeting) and reference docs (click to open the
 * .md in the OS editor, e.g. Obsidian). Surfaces the structure so a connected
 * repo is visible even when empty.
 */
export function KbSection() {
  const t = useT();
  const selectMeeting = useScribe((s) => s.selectMeeting);
  const [collapsed, setCollapsed] = useState(false);
  const [entries, setEntries] = useState<{
    company: KbEntry[];
    personal: KbEntry[];
  } | null>(null);

  useEffect(() => {
    let alive = true;
    const load = () => {
      void window.scribe.llm
        .listKbEntries()
        .then((e) => {
          if (alive) setEntries(e);
        })
        .catch(() => undefined);
    };
    load();
    // Refetch when the KB changes (materialize / pull / edit all broadcast it).
    const off = window.scribe.tree.onInvalidated(load);
    return () => {
      alive = false;
      off?.();
    };
  }, []);

  const header = (
    <button
      type="button"
      onClick={() => setCollapsed(!collapsed)}
      aria-expanded={!collapsed}
      className="group flex flex-1 items-center gap-1 rounded text-left text-[11px] font-medium uppercase tracking-wider text-sidebar-foreground/55 transition-colors hover:text-sidebar-foreground/80"
    >
      <HugeiconsIcon
        icon={ArrowRight01Icon}
        className={cn(
          "size-3 shrink-0 transition-transform",
          !collapsed && "rotate-90",
        )}
      />
      <HugeiconsIcon icon={FolderLibraryIcon} className="size-3 shrink-0" />
      {t("header.kb")}
    </button>
  );

  const group = (label: string, items: KbEntry[]) => (
    <div className="flex flex-col gap-px">
      <div className="px-2 pt-1.5 text-[10px] font-medium uppercase tracking-wider text-sidebar-foreground/40">
        {label} · {items.length}
      </div>
      {items.map((e, i) => (
        <button
          key={`${e.kind}-${e.meetingId ?? e.path ?? i}`}
          type="button"
          onClick={() => {
            if (e.kind === "meeting" && e.meetingId) {
              void selectMeeting(e.meetingId);
            } else if (e.path) {
              void window.scribe.llm.openKbFile(e.path);
            }
          }}
          className="flex items-center gap-2 rounded-md px-2 py-1 text-left text-[13px] text-sidebar-foreground/80 transition-colors hover:bg-sidebar-accent/60 hover:text-sidebar-foreground"
        >
          <span
            className={cn(
              "size-1.5 shrink-0 rounded-full",
              e.kind === "doc" ? "bg-primary/50" : "bg-sidebar-foreground/30",
            )}
          />
          <span className="flex-1 truncate">{e.title}</span>
        </button>
      ))}
    </div>
  );

  return (
    <div className="mt-2 flex shrink-0 flex-col gap-0.5 px-2 pb-3 pt-2">
      <div className="flex items-center px-1 pb-1">{header}</div>
      {!collapsed && (
        <div className="flex max-h-64 flex-col gap-1 overflow-y-auto">
          {group(t("kbSection.company"), entries?.company ?? [])}
          {group(t("kbSection.personal"), entries?.personal ?? [])}
        </div>
      )}
    </div>
  );
}
