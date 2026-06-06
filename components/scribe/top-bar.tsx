"use client";

import { StartScribeButton } from "./start-scribe-button";
import { Button } from "@/components/ui/button";
import { HugeiconsIcon } from "@hugeicons/react";
import { Refresh01Icon } from "@hugeicons/core-free-icons";
import { useScribe } from "@/lib/store";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export function TopBar() {
  const t = useT();
  const refresh = useScribe((s) => s.refreshActiveView);
  const refreshing = useScribe((s) => s.refreshing);

  return (
    <div className="relative flex h-12 shrink-0 items-center gap-3 border-b px-3 [-webkit-app-region:drag]">
      {/* Spacer keeps the action group right-aligned. The transcription-mode
          and AI-provider selectors that used to sit here moved to Settings —
          the top bar stays minimal chrome (search lives in the sidebar). */}
      <div className="flex-1" />

      <div className="flex shrink-0 items-center gap-1 [-webkit-app-region:no-drag]">
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={() => void refresh()}
          disabled={refreshing}
          aria-label={t("topbar.refresh")}
          title={t("topbar.refresh")}
        >
          <HugeiconsIcon
            icon={Refresh01Icon}
            className={cn("size-4", refreshing && "animate-spin")}
          />
        </Button>
        <StartScribeButton />
      </div>
    </div>
  );
}
