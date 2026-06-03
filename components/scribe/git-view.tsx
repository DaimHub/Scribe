"use client";

import { useEffect, useState } from "react";
import type { MeetingDetail } from "@/lib/scribe-global";
import { useT } from "@/lib/i18n";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  FolderLibraryIcon,
  GitBranchIcon,
  GitCommitIcon,
} from "@hugeicons/core-free-icons";

type Commit = {
  hash: string;
  date_ms: number;
  author: string;
  message: string;
};

/**
 * Per-note versioning. The meeting's notes live as a Markdown file in the
 * git-backed KB (company/ synced, or private/ local); this tab surfaces where
 * it lives and its commit history. A foundation for diff/restore later.
 */
export function GitView({ detail }: { detail: MeetingDetail }) {
  const t = useT();
  const [history, setHistory] = useState<Commit[] | null>(null);
  const hasNote = !!detail.note?.body;

  useEffect(() => {
    let alive = true;
    void window.scribe.meetings
      .getNoteHistory(detail.meeting.id)
      .then((h) => {
        if (alive) setHistory(h);
      })
      .catch(() => {
        if (alive) setHistory([]);
      });
    return () => {
      alive = false;
    };
    // Refetch when the note changes (an edit/regeneration adds a commit).
  }, [detail.meeting.id, detail.note]);

  if (!hasNote) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 py-16 text-center">
        <div className="max-w-sm text-sm text-muted-foreground">
          {t("git.empty")}
        </div>
      </div>
    );
  }

  const isCompany = detail.meeting.visibility === "company";

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-6 px-8 py-6 pb-16">
      <div className="flex items-center gap-2 rounded-lg border bg-card p-4 text-sm">
        <HugeiconsIcon
          icon={FolderLibraryIcon}
          className="size-4 shrink-0 text-muted-foreground"
        />
        <span>
          {isCompany ? t("git.section.company") : t("git.section.personal")}
        </span>
      </div>

      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-2">
          <HugeiconsIcon
            icon={GitBranchIcon}
            className="size-4 text-muted-foreground"
          />
          <h2 className="text-sm font-semibold tracking-tight">
            {t("git.history")}
          </h2>
        </div>
        {history === null ? (
          <div className="px-1 py-2 text-xs text-muted-foreground">…</div>
        ) : history.length === 0 ? (
          <div className="px-1 py-2 text-xs text-muted-foreground">
            {t("git.noCommits")}
          </div>
        ) : (
          <ul className="flex flex-col">
            {history.map((c) => (
              <li
                key={c.hash}
                className="flex items-start gap-2.5 border-b py-2.5 text-sm last:border-b-0"
              >
                <HugeiconsIcon
                  icon={GitCommitIcon}
                  className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
                />
                <div className="flex min-w-0 flex-col">
                  <span className="truncate">{c.message}</span>
                  <span className="font-mono text-[11px] text-muted-foreground">
                    {c.author} · {new Date(c.date_ms).toLocaleString()} ·{" "}
                    {c.hash.slice(0, 7)}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
