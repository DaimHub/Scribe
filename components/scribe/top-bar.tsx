"use client";

import { StartScribeButton } from "./start-scribe-button";
import { Button } from "@/components/ui/button";
import { HugeiconsIcon } from "@hugeicons/react";
import { TerminalIcon } from "@hugeicons/core-free-icons";
import { useScribe } from "@/lib/store";
import { useT } from "@/lib/i18n";

export function TopBar() {
  const t = useT();
  const terminalOpen = useScribe((s) => s.terminalOpen);
  const toggleTerminal = useScribe((s) => s.toggleTerminal);

  return (
    <div className="relative flex h-12 shrink-0 items-center gap-3 border-b px-3 [-webkit-app-region:drag]">
      {/* Spacer keeps the action group right-aligned. The transcription-mode
          and AI-provider selectors that used to sit here moved to Settings —
          the top bar stays minimal chrome (search lives in the sidebar). */}
      <div className="flex-1" />

      <div className="flex shrink-0 items-center gap-1 [-webkit-app-region:no-drag]">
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
