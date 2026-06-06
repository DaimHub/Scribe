"use client";

import { useState, type ReactNode } from "react";
import { useT } from "@/lib/i18n";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import type { KbSection } from "@/lib/kb-dnd";

/**
 * Confirms a drag-and-drop move that crosses the Personal↔Team boundary, in
 * both directions: moving into Team puts the note in the git-tracked company
 * folder (it becomes shareable with colleagues); moving back into Personal
 * pulls it out of the shared folder (it becomes private/local again). Same-
 * section moves run immediately with no prompt.
 *
 * `requestCross(from, to, exec)` runs `exec` straight away when from === to,
 * otherwise stages it behind the confirmation dialog. Mount `crossDialog` once
 * in the consuming tree (sidebar or Versioning view).
 */
export function useKbCrossSectionMove(): {
  requestCross: (from: KbSection, to: KbSection, exec: () => void) => void;
  crossDialog: ReactNode;
} {
  const t = useT();
  const [pending, setPending] = useState<{
    to: KbSection;
    exec: () => void;
  } | null>(null);

  const requestCross = (
    from: KbSection,
    to: KbSection,
    exec: () => void,
  ): void => {
    if (from === to) {
      exec();
      return;
    }
    setPending({ to, exec });
  };

  const sharing = pending?.to === "company";
  const crossDialog = (
    <Dialog
      open={pending != null}
      onOpenChange={(o: boolean) => {
        if (!o) setPending(null);
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {sharing ? t("kbMove.shareTitle") : t("kbMove.privateTitle")}
          </DialogTitle>
          <DialogDescription>
            {sharing ? t("kbMove.shareBody") : t("kbMove.privateBody")}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" onClick={() => setPending(null)}>
            {t("common.cancel")}
          </Button>
          <Button
            onClick={() => {
              pending?.exec();
              setPending(null);
            }}
          >
            {sharing ? t("kbMove.shareConfirm") : t("kbMove.privateConfirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  return { requestCross, crossDialog };
}
