"use client";

import { HugeiconsIcon } from "@hugeicons/react";
import { cn } from "@/lib/utils";

/**
 * Shared page header for the top-level section views (Tasks, Calendar,
 * People, Git). Sits OUTSIDE the view's scroll container so it stays pinned
 * while the content scrolls. Structure: icon + title (+ optional right-side
 * actions) on one row, optional subtitle below, then any extra toolbar rows
 * passed as children.
 */
export function ViewHeader({
  icon,
  title,
  subtitle,
  actions,
  className,
  children,
}: {
  icon: React.ComponentProps<typeof HugeiconsIcon>["icon"];
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  className?: string;
  children?: React.ReactNode;
}) {
  return (
    <header
      className={cn(
        "mx-auto w-full max-w-3xl shrink-0 px-8 pb-4 pt-6",
        className,
      )}
    >
      <div className="flex items-center gap-3">
        <HugeiconsIcon icon={icon} className="size-6 text-foreground/80" />
        <h1 className="text-2xl font-bold tracking-tight">{title}</h1>
        {actions && (
          <div className="ml-auto flex items-center gap-2">{actions}</div>
        )}
      </div>
      {subtitle && (
        <p className="mt-1.5 max-w-prose text-sm text-muted-foreground">
          {subtitle}
        </p>
      )}
      {children}
    </header>
  );
}
