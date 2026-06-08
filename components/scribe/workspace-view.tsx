"use client";

import { lazy, Suspense } from "react";
import { useScribe, workspaceTabKey, type WorkspaceTab } from "@/lib/store";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { MeetingView, KbGateBanner } from "./meeting-view";
import { Wordmark } from "./wordmark";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  Cancel01Icon,
  Note01Icon,
  SourceCodeIcon,
} from "@hugeicons/core-free-icons";

// DocBody pulls in CodeMirror (markdown editor). Keep it out of the initial
// renderer chunk — it only loads once the user opens a doc tab.
const DocBody = lazy(() =>
  import("./doc-view").then((m) => ({ default: m.DocBody })),
);

function docLabel(p: string): string {
  return p.split("/").pop()?.replace(/\.(md|markdown)$/i, "") ?? p;
}

/**
 * The unified workspace (section "meetings"): one Obsidian-style tab strip
 * over meetings AND KB docs. Several open at once, click a tab to switch, ✕ to
 * close. A meeting tab renders the rich meeting view (header / transcript /
 * tasks / notes); a doc tab renders the Markdown file — both with the same
 * Markdown styling and the same tab chrome.
 */
export function WorkspaceView() {
  const openTabs = useScribe((s) => s.openTabs);
  const activeTab = useScribe((s) => s.activeTab);

  if (openTabs.length === 0 || !activeTab) {
    return <EmptyWorkspace />;
  }

  const activeKey = workspaceTabKey(activeTab);

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Tab bar — shared by both kinds */}
      <div className="flex shrink-0 items-center gap-px overflow-x-auto border-b px-2">
        {openTabs.map((tab) => (
          <TabButton
            key={workspaceTabKey(tab)}
            tab={tab}
            active={workspaceTabKey(tab) === activeKey}
          />
        ))}
      </div>

      {/* Active tab body */}
      {activeTab.kind === "meeting" ? (
        <MeetingView />
      ) : (
        <Suspense
          fallback={
            <div className="flex flex-1 items-center justify-center text-xs text-muted-foreground">
              …
            </div>
          }
        >
          <DocBody key={activeTab.path} path={activeTab.path} />
        </Suspense>
      )}
    </div>
  );
}

function TabButton({ tab, active }: { tab: WorkspaceTab; active: boolean }) {
  const selectMeeting = useScribe((s) => s.selectMeeting);
  const openDoc = useScribe((s) => s.openDoc);
  const closeTab = useScribe((s) => s.closeTab);
  const t = useT();

  const icon = tab.kind === "doc" ? SourceCodeIcon : Note01Icon;

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() =>
        tab.kind === "meeting" ? void selectMeeting(tab.id) : openDoc(tab.path)
      }
      className={cn(
        "group/tab flex max-w-[220px] shrink-0 cursor-default items-center gap-1.5 border-b-2 px-3 py-2 text-[13px] transition-colors",
        active
          ? "border-primary text-foreground"
          : "border-transparent text-muted-foreground hover:text-foreground",
      )}
    >
      <HugeiconsIcon icon={icon} className="size-3.5 shrink-0 opacity-70" />
      <span className="truncate">
        {tab.kind === "doc" ? docLabel(tab.path) : <MeetingTabLabel id={tab.id} />}
      </span>
      <button
        type="button"
        aria-label={t("common.cancel")}
        onClick={(e) => {
          e.stopPropagation();
          closeTab(tab);
        }}
        className={cn(
          "inline-flex size-4 shrink-0 items-center justify-center rounded transition-opacity hover:bg-accent",
          active ? "opacity-70" : "opacity-0 group-hover/tab:opacity-100",
        )}
      >
        <HugeiconsIcon icon={Cancel01Icon} className="size-3" />
      </button>
    </div>
  );
}

/** Live meeting-tab label — tracks the title in the loaded tree, and prefers
 *  the active meeting's detail so an inline rename shows instantly. */
function MeetingTabLabel({ id }: { id: string }) {
  const listTitle = useScribe((s) => s.meetings.find((m) => m.id === id)?.title);
  const detailTitle = useScribe((s) =>
    s.selectedId === id ? s.detail?.meeting.title : undefined,
  );
  return <>{detailTitle || listTitle || "…"}</>;
}

function EmptyWorkspace() {
  const t = useT();
  return (
    <div className="flex flex-1 flex-col items-center justify-center px-6">
      <Wordmark className="text-6xl text-foreground/90" />
      <div className="mt-5 text-base font-medium">{t("meeting.empty.title")}</div>
      <p className="mt-1.5 max-w-sm text-center text-sm text-muted-foreground">
        {t("meeting.empty.hint")}
      </p>
      <KbGateBanner />
    </div>
  );
}
