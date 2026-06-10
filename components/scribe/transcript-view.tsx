"use client";

import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import type { MeetingDetail } from "@/lib/scribe-global";
import { SpeakerChip } from "./speaker-chip";
import { formatDuration, useScribe } from "@/lib/store";
import {
  findInFolded,
  foldText,
  notifyFindRepaint,
  registerFindProvider,
  type FindQuery,
  type Folded,
} from "@/lib/find";
import {
  getPlayback,
  seekTo,
  subscribePlayback,
} from "@/lib/audio-playback";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { HugeiconsIcon } from "@hugeicons/react";
import { SparklesIcon } from "@hugeicons/core-free-icons";
import { useT } from "@/lib/i18n";

export function TranscriptView({ detail }: { detail: MeetingDetail }) {
  const t = useT();
  const labelFor = useMemo(() => {
    const map = new Map(detail.speakers.map((s) => [s.speaker_id, s.display_name]));
    return (id: string | null) => (id ? (map.get(id) ?? id) : t("transcript.speaker"));
  }, [detail.speakers, t]);

  const playback = useSyncExternalStore(subscribePlayback, getPlayback, getPlayback);
  const activeIdx =
    playback.meetingId === detail.meeting.id ? playback.activeSegmentIdx : -1;
  const hasAudio = !!(detail.meeting.mic_wav_path || detail.meeting.sys_wav_path);
  const meetingId = detail.meeting.id;
  // The transcript tab is `keepMounted` (preserves scroll/measurements across
  // tab switches), so this renders even while the Summary tab is showing —
  // i.e. inside a `display:none` panel. Virtualizing a hidden container makes
  // every segment measure 0px, so the virtualizer thinks they ALL fit, renders
  // the entire transcript, re-measures 0, and loops forever (React error #185,
  // a blank "Application error" on load). Only virtualize when actually shown.
  const isActiveTab = useScribe((s) => s.meetingTab === "transcript");

  const containerRef = useRef<HTMLDivElement>(null);
  const [scrollEl, setScrollEl] = useState<HTMLElement | null>(null);
  const [scrollMargin, setScrollMargin] = useState(0);

  // The transcript shares the meeting view's outer scroll container with the
  // header + tabs row. Resolve the viewport element once mounted, then keep
  // the offset between viewport top and our container top in sync so the
  // virtualizer can place items correctly.
  useLayoutEffect(() => {
    if (!containerRef.current) return;
    const viewport = containerRef.current.closest(
      '[data-slot="scroll-area-viewport"]',
    ) as HTMLElement | null;
    setScrollEl(viewport);
  }, []);

  useLayoutEffect(() => {
    if (!scrollEl || !containerRef.current) return;
    const measure = () => {
      if (!containerRef.current || !scrollEl) return;
      const container = containerRef.current.getBoundingClientRect();
      const viewport = scrollEl.getBoundingClientRect();
      // Round to whole pixels and bail when unchanged. Sub-pixel jitter from
      // getBoundingClientRect() (transforms / devicePixelRatio) otherwise feeds
      // the ResizeObserver → setState → re-render → virtualizer reflow → RO
      // cycle into an infinite loop (React error #185 "Maximum update depth")
      // in production builds — a blank "Application error" on load.
      const next = Math.round(
        container.top - viewport.top + scrollEl.scrollTop,
      );
      setScrollMargin((prev) => (prev === next ? prev : next));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(scrollEl);
    if (containerRef.current.parentElement) {
      ro.observe(containerRef.current.parentElement);
    }
    return () => ro.disconnect();
  }, [scrollEl]);

  const virtualizer = useVirtualizer({
    count: detail.transcript.length,
    getScrollElement: () => scrollEl,
    estimateSize: () => 96,
    overscan: 8,
    scrollMargin,
    measureElement: (el) => el.getBoundingClientRect().height,
  });

  // Follow playback: keep the active segment in view. `align: "auto"` only
  // scrolls when it's off-screen, so a user reading ahead isn't yanked back
  // on every segment boundary.
  useEffect(() => {
    if (activeIdx < 0 || !scrollEl) return;
    virtualizer.scrollToIndex(activeIdx, { align: "auto" });
  }, [activeIdx, scrollEl, virtualizer]);

  // --- Cmd+F integration -----------------------------------------------
  // Only the visible rows exist in the DOM, so the find engine can't scan
  // this list. Instead we register a provider that searches the segment DATA
  // (every occurrence counts, on-screen or not) and drives the virtualizer to
  // navigate; the engine paints whatever rows happen to be mounted.
  const findMatchesRef = useRef<{ segIdx: number; start: number; end: number }[]>([]);
  const foldedSegsRef = useRef<{
    transcript: MeetingDetail["transcript"];
    matchCase: boolean;
    folded: Folded[];
  } | null>(null);

  useEffect(() => {
    if (!isActiveTab || !scrollEl) return;
    const rowTextNode = (segIdx: number): Text | null => {
      const el = containerRef.current?.querySelector<HTMLElement>(
        `[data-index="${segIdx}"] [data-find-seg]`,
      );
      const tn = el?.firstChild;
      return tn && tn.nodeType === Node.TEXT_NODE ? (tn as Text) : null;
    };
    return registerFindProvider({
      el: () => containerRef.current,
      search: (q: FindQuery | null) => {
        findMatchesRef.current = [];
        if (!q) return 0;
        // Folding every segment is the per-query cost; cache it per
        // transcript + case-mode so typing only re-folds the query.
        let cache = foldedSegsRef.current;
        if (
          !cache ||
          cache.transcript !== detail.transcript ||
          cache.matchCase !== q.matchCase
        ) {
          cache = {
            transcript: detail.transcript,
            matchCase: q.matchCase,
            folded: detail.transcript.map((s) =>
              foldText(s.text, { matchCase: q.matchCase }),
            ),
          };
          foldedSegsRef.current = cache;
        }
        const out: { segIdx: number; start: number; end: number }[] = [];
        cache.folded.forEach((folded, segIdx) => {
          for (const m of findInFolded(folded, q.folded)) {
            out.push({ segIdx, start: m.start, end: m.end });
          }
        });
        findMatchesRef.current = out;
        return out.length;
      },
      setActive: (local, opts) => {
        if (local == null) return;
        const m = findMatchesRef.current[local];
        if (!m) return;
        if (!opts.scroll) {
          notifyFindRepaint();
          return;
        }
        // With dynamic row measurement a single scrollToIndex can land short
        // of the target — retry a few frames until the row mounts.
        let tries = 0;
        const go = () => {
          virtualizer.scrollToIndex(m.segIdx, { align: "center" });
          tries += 1;
          if (tries < 4 && !rowTextNode(m.segIdx)) {
            window.requestAnimationFrame(go);
          } else {
            notifyFindRepaint();
          }
        };
        go();
      },
      matchRect: (local) => {
        const m = findMatchesRef.current[local];
        const tn = m ? rowTextNode(m.segIdx) : null;
        if (!m || !tn) return null;
        const len = tn.data.length;
        const range = document.createRange();
        range.setStart(tn, Math.min(m.start, len));
        range.setEnd(tn, Math.min(m.end, len));
        return range.getBoundingClientRect();
      },
      getVisibleRanges: (activeLocal) => {
        const ranges: Range[] = [];
        let active: Range | null = null;
        const container = containerRef.current;
        if (!container) return { ranges, active };
        const mounted = new Map<number, Text>();
        container
          .querySelectorAll<HTMLElement>("[data-index]")
          .forEach((row) => {
            const idx = Number(row.dataset.index);
            const tn = row.querySelector<HTMLElement>("[data-find-seg]")
              ?.firstChild;
            if (!Number.isNaN(idx) && tn?.nodeType === Node.TEXT_NODE) {
              mounted.set(idx, tn as Text);
            }
          });
        findMatchesRef.current.forEach((m, i) => {
          const tn = mounted.get(m.segIdx);
          if (!tn) return;
          const len = tn.data.length;
          const range = document.createRange();
          range.setStart(tn, Math.min(m.start, len));
          range.setEnd(tn, Math.min(m.end, len));
          ranges.push(range);
          if (i === activeLocal) active = range;
        });
        return { ranges, active };
      },
    });
  }, [isActiveTab, scrollEl, detail.transcript, virtualizer]);

  // Rows mount/unmount as the user scrolls — let the engine re-resolve which
  // matches are paintable after every render. No-op while find is idle.
  useEffect(() => {
    notifyFindRepaint();
  });

  if (detail.transcript.length === 0) {
    return <TranscriptEmptyOrLoading meetingId={detail.meeting.id} />;
  }

  const items = scrollEl && isActiveTab ? virtualizer.getVirtualItems() : [];

  return (
    // data-find-exclude: the registered provider owns this subtree's matches
    // (the DOM scan would only see the rendered rows and double-count them).
    <div
      ref={containerRef}
      data-find-exclude=""
      className="mx-auto max-w-3xl px-8 py-6"
    >
      <div
        className="relative w-full"
        style={{ height: scrollEl ? virtualizer.getTotalSize() : undefined }}
      >
        {items.map((virtual) => {
          const seg = detail.transcript[virtual.index];
          const isActive = virtual.index === activeIdx;
          return (
            <div
              key={seg.segment_idx}
              data-index={virtual.index}
              ref={virtualizer.measureElement}
              className={cn(
                "flex gap-3 rounded-md py-1 pb-4 -mx-2 px-2 transition-colors",
                isActive && "bg-primary/5",
              )}
              style={{
                position: "absolute",
                top: 0,
                left: 0,
                width: "100%",
                transform: `translateY(${virtual.start - scrollMargin}px)`,
              }}
            >
              {hasAudio ? (
                <Button
                  variant="link"
                  onClick={() => seekTo(meetingId, seg.start_ms / 1000)}
                  className="h-auto w-12 shrink-0 justify-end p-0 pt-0.5 font-mono text-[11px] font-normal tabular-nums text-muted-foreground hover:text-primary hover:no-underline"
                  title={t("transcript.jumpTo")}
                >
                  {formatDuration(seg.start_ms)}
                </Button>
              ) : (
                <span className="w-12 shrink-0 pt-0.5 text-right font-mono text-[11px] tabular-nums text-muted-foreground">
                  {formatDuration(seg.start_ms)}
                </span>
              )}
              <div className="flex flex-1 flex-col gap-1.5">
                <SpeakerChip
                  speakerId={seg.speaker_id}
                  displayName={labelFor(seg.speaker_id)}
                  className="self-start"
                  editable={!!seg.speaker_id}
                />
                <div data-find-seg="" className="text-sm leading-relaxed">
                  {seg.text}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function TranscriptEmptyOrLoading({ meetingId }: { meetingId: string }) {
  const t = useT();
  const processing = useScribe((s) => s.processing);
  const openSpeakerPrompt = useScribe((s) => s.openSpeakerPrompt);
  const isBusy =
    processing.kind === "processing" && processing.meetingId === meetingId;
  const isTranscribing =
    isBusy &&
    processing.kind === "processing" &&
    (processing.phase === "transcribe" || processing.flow === "transcribe-only" ||
      processing.flow === "full");
  if (isTranscribing) {
    return (
      <div className="mx-auto flex max-w-3xl flex-col gap-4 px-8 py-6">
        {Array.from({ length: 8 }).map((_, i) => (
          <div key={i} className="flex gap-3">
            <Skeleton className="h-3 w-12 shrink-0 rounded" />
            <div className="flex flex-1 flex-col gap-1.5">
              <Skeleton className="h-5 w-24 rounded-full" />
              <Skeleton className={cn("h-4 rounded", i % 3 === 0 ? "w-3/4" : "w-full")} />
              {i % 2 === 0 && <Skeleton className="h-4 w-1/2 rounded" />}
            </div>
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-16 text-center">
      <div className="text-sm font-medium text-muted-foreground">
        {t("transcript.empty.title")}
      </div>
      <div className="max-w-sm text-xs text-muted-foreground">
        {t("transcript.empty.body")}
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-center gap-2">
        <Button
          size="sm"
          className="gap-1.5"
          onClick={() =>
            // Funnel through the store prompt so the user always gets the
            // chance to set num_speakers + template before the pipeline runs.
            openSpeakerPrompt(meetingId, { kind: "process" })
          }
          disabled={isBusy}
        >
          <HugeiconsIcon icon={SparklesIcon} className="size-3.5" />
          {isBusy ? t("summary.processing") : t("header.process")}
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => openSpeakerPrompt(meetingId, { kind: "transcribe" })}
          disabled={isBusy}
        >
          {t("header.transcribeOnly")}
        </Button>
      </div>
    </div>
  );
}
