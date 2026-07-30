"use client";

import { useState } from "react";
import { useScribe } from "@/lib/store";
import type { MeetConferenceSummary } from "@/lib/scribe-global";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n";
import { Icon, RestartIcon, VideocameraIcon } from "@/components/ui/icon";

function fmtDuration(from: string | null, to: string | null): string {
  if (!from || !to) return "";
  const mins = Math.round((Date.parse(to) - Date.parse(from)) / 60000);
  if (!Number.isFinite(mins) || mins < 1) return "";
  return mins < 60 ? `${mins} min` : `${Math.floor(mins / 60)} h ${mins % 60}`;
}

function fmtWhen(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * Toolbar button + dialog that lists recent Google Meet conferences and lets
 * the user import one. Import runs the existing notes pipeline, so the result
 * is a normal Scribe meeting with the same .md note as a local recording.
 */
export function MeetImportDialog() {
  const t = useT();
  const accounts = useScribe((s) => s.calendarAccounts);
  const loadTree = useScribe((s) => s.loadTree);
  const selectMeeting = useScribe((s) => s.selectMeeting);
  const reportError = useScribe((s) => s.reportError);

  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conferences, setConferences] = useState<MeetConferenceSummary[]>([]);
  const [importingName, setImportingName] = useState<string | null>(null);

  async function refresh() {
    setLoading(true);
    setError(null);
    try {
      const res = await window.scribe.meet.listConferences();
      setConferences(res.conferences);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  async function importOne(c: MeetConferenceSummary) {
    setImportingName(c.name);
    setError(null);
    try {
      const res = await window.scribe.meet.import({ conferenceName: c.name });
      setOpen(false);
      await loadTree();
      await selectMeeting(res.meetingId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      reportError(msg);
    } finally {
      setImportingName(null);
    }
  }

  const disabled = accounts.length === 0;

  return (
    <>
      <Button
        size="sm"
        variant="outline"
        className="gap-1.5"
        disabled={disabled}
        title={disabled ? t("meet.notConnected") : t("meet.import")}
        onClick={() => {
          setOpen(true);
          void refresh();
        }}
      >
        <Icon icon={VideocameraIcon} className="size-3.5" />
        {t("meet.import")}
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="w-[560px] max-w-[90vw]">
          <DialogHeader>
            <DialogTitle>{t("meet.dialogTitle")}</DialogTitle>
            <DialogDescription>{t("meet.dialogDesc")}</DialogDescription>
          </DialogHeader>

          {loading ? (
            <div className="py-8 text-center text-sm text-muted-foreground">
              {t("meet.loading")}
            </div>
          ) : error ? (
            <div className="flex flex-col items-center gap-3 py-8 text-center">
              <p className="px-4 text-sm text-destructive">{error}</p>
              <Button
                size="sm"
                variant="outline"
                onClick={() => void refresh()}
              >
                {t("common.retry")}
              </Button>
            </div>
          ) : conferences.length === 0 ? (
            <div className="py-8 text-center text-sm text-muted-foreground">
              {t("meet.empty")}
            </div>
          ) : (
            <ul className="flex max-h-96 flex-col gap-1 overflow-y-auto">
              {conferences.map((c) => {
                const importing = importingName === c.name;
                const canImport = c.hasTranscript && !c.alreadyImported;
                return (
                  <li key={c.name}>
                    <div className="flex items-center gap-3 rounded-md border bg-card px-3 py-2.5">
                      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="truncate text-sm font-medium">
                          {fmtWhen(c.startTime) || c.name}
                          {/* Duration: one event can have several sessions
                              (empty room, then the real meeting) and the start
                              time alone doesn't say which is which. */}
                          {fmtDuration(c.startTime, c.endTime) && (
                            <span className="font-normal text-muted-foreground">
                              {" · "}
                              {fmtDuration(c.startTime, c.endTime)}
                            </span>
                          )}
                        </span>
                        <span
                          className={cn(
                            "text-[11px]",
                            c.hasTranscript
                              ? "text-muted-foreground"
                              : "text-amber-600 dark:text-amber-500",
                          )}
                        >
                          {c.alreadyImported
                            ? t("meet.alreadyImported")
                            : c.hasTranscript
                              ? t("meet.transcriptReady")
                              : t("meet.noTranscript")}
                        </span>
                      </div>
                      {c.alreadyImported ? (
                        <span className="shrink-0 text-[11px] font-medium text-muted-foreground">
                          {t("meet.alreadyImported")}
                        </span>
                      ) : (
                        <Button
                          size="xs"
                          variant={canImport ? "default" : "outline"}
                          disabled={!canImport || importing}
                          onClick={() => void importOne(c)}
                          className="shrink-0 gap-1.5"
                        >
                          {importing && (
                            <Icon
                              icon={RestartIcon}
                              className="size-3 animate-spin"
                            />
                          )}
                          {importing
                            ? t("meet.importing")
                            : t("meet.importAction")}
                        </Button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
