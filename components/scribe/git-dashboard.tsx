"use client";

import { useEffect, useState } from "react";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  FolderLibraryIcon,
  GitBranchIcon,
  GitCommitIcon,
  Refresh01Icon,
} from "@hugeicons/core-free-icons";
import type { CompanyKbStatus, KbEntry } from "@/lib/scribe-global";

type Commit = {
  repo: "company" | "personal";
  hash: string;
  date_ms: number;
  author: string;
  message: string;
};

/**
 * Top-level "Git" view (sidebar nav, below Personnes): the versioning hub for
 * the file-native KB — company-repo sync status + actions, the company/private
 * structure with its reference docs, and recent commit activity across both
 * repos. Meetings live in the RÉUNIONS tree (not duplicated here).
 */
export function GitDashboard() {
  const t = useT();
  const openKbFile = (path?: string) => {
    if (path) void window.scribe.llm.openKbFile(path);
  };
  const [status, setStatus] = useState<CompanyKbStatus | null>(null);
  const [entries, setEntries] = useState<{
    company: KbEntry[];
    personal: KbEntry[];
  } | null>(null);
  const [commits, setCommits] = useState<Commit[] | null>(null);
  const [syncing, setSyncing] = useState(false);

  useEffect(() => {
    let alive = true;
    const load = () => {
      void window.scribe.llm
        .getCompanyKbStatus()
        .then((s) => alive && setStatus(s))
        .catch(() => undefined);
      void window.scribe.llm
        .listKbEntries()
        .then((e) => alive && setEntries(e))
        .catch(() => undefined);
      void window.scribe.llm
        .recentKbCommits()
        .then((c) => alive && setCommits(c))
        .catch(() => undefined);
    };
    load();
    const off = window.scribe.tree.onInvalidated(load);
    return () => {
      alive = false;
      off?.();
    };
  }, []);

  async function sync() {
    setSyncing(true);
    try {
      setStatus(await window.scribe.llm.syncCompanyKb());
      void window.scribe.llm.recentKbCommits().then(setCommits).catch(() => undefined);
    } finally {
      setSyncing(false);
    }
  }

  const meetingCount = (items: KbEntry[]) =>
    items.filter((e) => e.kind === "meeting").length;

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-10 pb-16 pt-8">
      <header className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h2 className="text-2xl font-bold tracking-tight">{t("git.title")}</h2>
          <p className="text-sm text-muted-foreground">{t("git.subtitle")}</p>
        </div>
        {status?.cloned && (
          <Button
            size="sm"
            variant="outline"
            onClick={() => void sync()}
            disabled={syncing}
            className="gap-1.5"
          >
            <HugeiconsIcon
              icon={Refresh01Icon}
              className={cn("size-3.5", syncing && "animate-spin")}
            />
            {syncing
              ? t("settings.ai.companyKb.busy")
              : t("settings.ai.companyKb.sync")}
          </Button>
        )}
      </header>

      <section className="flex flex-col gap-2 rounded-xl border bg-card p-5">
        <h3 className="text-sm font-semibold tracking-tight">
          {t("git.companyRepo")}
        </h3>
        {status?.configured ? (
          <>
            <div className="break-all font-mono text-xs text-muted-foreground">
              {status.companyPath}
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
              {status.branch && <span>{status.branch}</span>}
              <span>
                ↑{status.ahead} ↓{status.behind}
              </span>
              {status.dirty && (
                <span>{t("settings.ai.companyKb.localChanges")}</span>
              )}
              {status.conflicted.length > 0 && (
                <span className="text-destructive">
                  {t("settings.ai.companyKb.conflict")}
                </span>
              )}
              {status.lastPullMs && (
                <span>
                  {t("settings.ai.companyKb.lastSync")}{" "}
                  {new Date(status.lastPullMs).toLocaleString()}
                </span>
              )}
            </div>
            {status.lastError && (
              <div className="text-xs text-destructive">{status.lastError}</div>
            )}
          </>
        ) : (
          <p className="text-xs text-muted-foreground">
            {t("settings.ai.companyKb.notConfigured")}
          </p>
        )}
      </section>

      <section className="flex flex-col gap-3">
        <h3 className="text-sm font-semibold tracking-tight">
          {t("git.structure")}
        </h3>
        {(["company", "personal"] as const).map((repo) => {
          const items = entries?.[repo] ?? [];
          const docs = items.filter((e) => e.kind === "doc");
          return (
            <div key={repo} className="flex flex-col gap-1 rounded-lg border p-3">
              <div className="flex items-center gap-2 text-sm font-medium">
                <HugeiconsIcon
                  icon={FolderLibraryIcon}
                  className="size-4 text-muted-foreground"
                />
                {repo === "company"
                  ? t("kbSection.company")
                  : t("kbSection.personal")}
                <span className="text-xs font-normal text-muted-foreground">
                  · {meetingCount(items)} {t("git.meetings")} · {docs.length}{" "}
                  {t("git.docs")}
                </span>
              </div>
              {docs.map((e, i) => (
                <button
                  key={`${e.path ?? i}`}
                  type="button"
                  onClick={() => openKbFile(e.path)}
                  className="flex items-center gap-2 rounded px-1 py-0.5 text-left text-[13px] text-muted-foreground transition-colors hover:text-foreground"
                >
                  <span className="size-1.5 shrink-0 rounded-full bg-primary/50" />
                  <span className="truncate">{e.title}</span>
                </button>
              ))}
            </div>
          );
        })}
      </section>

      <section className="flex flex-col gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold tracking-tight">
          <HugeiconsIcon
            icon={GitBranchIcon}
            className="size-4 text-muted-foreground"
          />
          {t("git.activity")}
        </h3>
        {commits === null ? (
          <div className="px-1 py-2 text-xs text-muted-foreground">…</div>
        ) : commits.length === 0 ? (
          <div className="px-1 py-2 text-xs text-muted-foreground">
            {t("git.noCommits")}
          </div>
        ) : (
          <ul className="flex flex-col">
            {commits.map((c) => (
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
                    {c.repo === "company"
                      ? t("kbSection.company")
                      : t("kbSection.personal")}{" "}
                    · {c.author} · {new Date(c.date_ms).toLocaleString()} ·{" "}
                    {c.hash.slice(0, 7)}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
