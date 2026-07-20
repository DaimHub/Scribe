"use client";

import { Button } from "@/components/ui/button";
import { Icon, AltArrowDownIcon, StarsIcon } from "@/components/ui/icon";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useT } from "@/lib/i18n";
import { useScribe } from "@/lib/store";
import { useTemplatesList } from "@/lib/use-templates-list";
import { TemplateMenuItems } from "./template-menu-items";

/** Generate / Process button that, when clicked, opens a template picker
 *  popup. Clicking a template = persist on the meeting + invoke the parent's
 *  `onPick` (which processes the meeting or opens the handoff). The template
 *  choice is bound to the action via the dropdown — no orphan picker state once
 *  notes exist. Shared by the summary and notes views (previously duplicated
 *  byte-for-byte). */
export function TemplatePickerButton({
  currentTemplateId,
  hasTranscript,
  isBusy,
  onPick,
}: {
  currentTemplateId: string | null;
  hasTranscript: boolean;
  isBusy: boolean;
  onPick: (templateId: string) => void;
}) {
  const t = useT();
  const { templates, defaultId } = useTemplatesList();
  const openSettingsSection = useScribe((s) => s.openSettingsSection);
  const selectedId = currentTemplateId ?? defaultId;
  const label = isBusy
    ? t("summary.processing")
    : hasTranscript
      ? t("summary.generateNotes")
      : t("summary.processMeeting");

  // Fallback when templates haven't loaded yet — plain button with the
  // backend's default template applied implicitly.
  if (!templates) {
    return (
      <Button size="sm" className="mt-2 gap-1.5" disabled={isBusy}>
        <Icon icon={StarsIcon} className="size-3.5" />
        {label}
      </Button>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={(props) => (
          <Button {...props} size="sm" className="mt-2 gap-1.5" disabled={isBusy}>
            <Icon icon={StarsIcon} className="size-3.5" />
            {label}
            <Icon icon={AltArrowDownIcon} className="size-3" />
          </Button>
        )}
      />
      <DropdownMenuContent align="center">
        <TemplateMenuItems
          templates={templates}
          selectedId={selectedId}
          defaultId={defaultId}
          onPick={onPick}
          onManage={() => openSettingsSection("templates")}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
