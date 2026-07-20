"use client";

import type { NotesTemplate } from "@/lib/scribe-global";
import {
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { Icon, Tick02Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";

interface Props {
  templates: NotesTemplate[];
  /** Currently active template for the meeting, after fallback to global
   *  default. Renders a check mark next to this entry. */
  selectedId: string;
  /** The user's global default template — tagged with a muted "default"
   *  badge so the fallback behavior is legible from the menu itself. */
  defaultId?: string;
  /** Fired when the user picks a template. Caller is responsible for
   *  persisting the choice on the meeting AND triggering the action that
   *  should follow (process the meeting or open the handoff).
   *
   *  Note: we use plain DropdownMenuItems instead of RadioGroup because
   *  selecting the already-active item is a meaningful action here ("run
   *  again with the current template"), and RadioGroup suppresses that. */
  onPick: (templateId: string) => void;
  /** When provided, appends a "Manage templates…" footer that jumps to the
   *  Settings → Templates section (create/edit/set-default live there). */
  onManage?: () => void;
}

export function TemplateMenuItems({
  templates,
  selectedId,
  defaultId,
  onPick,
  onManage,
}: Props) {
  const t = useT();
  return (
    <>
      {templates.map((tpl) => {
        const active = tpl.id === selectedId;
        return (
          <DropdownMenuItem key={tpl.id} onClick={() => onPick(tpl.id)}>
            <span
              className={cn(
                "flex size-4 shrink-0 items-center justify-center",
                active ? "text-foreground" : "text-transparent",
              )}
              aria-hidden
            >
              <Icon icon={Tick02Icon} className="size-3.5" />
            </span>
            <span className="truncate">{tpl.name}</span>
            {tpl.id === defaultId && (
              <span className="ml-auto pl-3 text-[10px] uppercase tracking-wider text-muted-foreground">
                {t("templates.defaultBadge")}
              </span>
            )}
          </DropdownMenuItem>
        );
      })}
      {onManage && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={onManage}>
            <span className="size-4 shrink-0" aria-hidden />
            <span className="text-muted-foreground">
              {t("templates.manage")}
            </span>
          </DropdownMenuItem>
        </>
      )}
    </>
  );
}
