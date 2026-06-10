"use client";

import { StartScribeButton } from "./start-scribe-button";
import { Button } from "@/components/ui/button";
import { HugeiconsIcon } from "@hugeicons/react";
import { GitCommitIcon, TerminalIcon } from "@hugeicons/core-free-icons";
import { useScribe } from "@/lib/store";
import { useT } from "@/lib/i18n";

export function TopBar() {
  const t = useT();
  const activeSection = useScribe((s) => s.activeSection);
  const terminalOpen = useScribe((s) => s.terminalOpen);
  const toggleTerminal = useScribe((s) => s.toggleTerminal);
  const diffPanelOpen = useScribe((s) => s.diffPanelOpen);
  const toggleDiffPanel = useScribe((s) => s.toggleDiffPanel);

  return (
    <div
      data-find-exclude=""
      className="relative flex h-12 shrink-0 items-center gap-3 border-b px-3 [-webkit-app-region:drag]"
    >
      {/* Spacer keeps the action group right-aligned. The transcription-mode
          and AI-provider selectors that used to sit here moved to Settings —
          the top bar stays minimal chrome (search lives in the sidebar). */}
      <div className="flex-1" />

      <div className="flex shrink-0 items-center gap-1 [-webkit-app-region:no-drag]">
        {/* "Changes" diff panel toggle — only in the workspace, where there's a
            page to diff. Versioning has its own inline diff. */}
        {activeSection === "meetings" && (
          <Button
            variant={diffPanelOpen ? "secondary" : "ghost"}
            size="icon-sm"
            onClick={() => toggleDiffPanel()}
            aria-pressed={diffPanelOpen}
            aria-label={t("topbar.diff")}
            title={t("topbar.diff")}
          >
            <HugeiconsIcon icon={GitCommitIcon} className="size-4" />
          </Button>
        )}
        <Button
          variant={terminalOpen ? "secondary" : "ghost"}
          size="icon-sm"
          onClick={() => toggleTerminal()}
          aria-pressed={terminalOpen}
          aria-label={t("topbar.terminal")}
          title={t("topbar.terminal")}
        >
          <HugeiconsIcon icon={TerminalIcon} className="size-4" />
        </Button>
        <StartScribeButton />
      </div>
    </div>
  );
}
