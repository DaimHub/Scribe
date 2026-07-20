"use client";

import {
  useEffect,
  useMemo,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { Dialog as BaseDialog } from "@base-ui/react/dialog";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  Dialog,
  DialogDescription,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import {
  useScribe,
  type MeetingTab,
  type SidebarSection,
  type WorkspaceTab,
} from "@/lib/store";
import { useT, useLanguage } from "@/lib/i18n";
import type { TranslationKey } from "@/lib/i18n/dictionaries";
import type {
  DisplayLanguage,
  KbTreeNode,
  MeetingRow,
} from "@/lib/scribe-global";
import { useTheme } from "next-themes";
import {
  DENSITIES,
  FONT_SCALE_STEP,
  MAX_FONT_SCALE,
  MAX_ZOOM,
  MIN_FONT_SCALE,
  MIN_ZOOM,
  PALETTES,
  useAppearance,
  ZOOM_STEP,
  type Density,
  type PaletteName,
} from "@/lib/appearance";
import { ACCENTS, useAccent, type AccentName } from "@/lib/accent";
import {
  Icon,
  AlignLeftIcon,
  AltArrowRightIcon,
  BranchingPathsUpIcon,
  CalendarIcon,
  Cancel01Icon,
  ChecklistMinimalisticIcon,
  CodeSquareIcon,
  CommandIcon,
  FileIcon,
  FilterIcon,
  FolderWithFilesIcon,
  ListIcon,
  MagniferIcon,
  MagniferZoomInIcon,
  MagniferZoomOutIcon,
  MonitorIcon,
  MoonIcon,
  NotesIcon,
  PaletteIcon,
  PenIcon,
  PinIcon,
  RecordIcon,
  RefreshIcon,
  SettingsIcon,
  StarsIcon,
  StopCircleIcon,
  SunIcon,
  TagIcon,
  TextIcon,
  Tick02Icon,
  TransferHorizontalIcon,
  TranslationIcon,
  UndoLeftIcon,
  UsersGroupTwoRoundedIcon,
  WaterdropIcon,
} from "@/components/ui/icon";

type IconType = typeof MagniferIcon;

// ---------------------------------------------------------------------------
// Matching. The palette owns filtering entirely (shouldFilter={false} on the
// cmdk root): one accent-insensitive scorer, applied to title/keywords/
// subtitle, decides both visibility and ordering. cmdk is left with what it
// does well — roving selection, keyboard nav, select dispatch — and never
// re-sorts the DOM, so results can't jump around as you type.
// ---------------------------------------------------------------------------

interface Folded {
  /** Lower-cased, diacritic-stripped text ("Réunion" → "reunion"). */
  text: string;
  /** map[foldedIndex] = index into the original string (for highlighting). */
  map: number[];
}

function foldString(s: string): Folded {
  let text = "";
  const map: number[] = [];
  let i = 0;
  for (const ch of s) {
    let base = ch.toLowerCase();
    if (base.length === 1) {
      const stripped = base.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
      if (stripped.length >= 1) base = stripped;
    }
    for (let k = 0; k < base.length; k++) {
      text += base[k];
      map.push(i);
    }
    i += ch.length;
  }
  return { text, map };
}

function tokenize(query: string): string[] {
  return foldString(query.trim()).text.split(/\s+/).filter(Boolean);
}

/** Score one query token against folded text. 0 = no match; 1 = exact. */
function scoreToken(tok: string, text: string): number {
  if (text === tok) return 1;
  if (text.startsWith(tok)) return 0.92;
  const idx = text.indexOf(tok);
  if (idx !== -1) {
    const atWordStart = /[^a-z0-9]/.test(text[idx - 1] ?? "");
    const positionPenalty = Math.min(
      0.08,
      (idx / Math.max(text.length, 1)) * 0.08
    );
    return (atWordStart ? 0.84 : 0.62) - positionPenalty;
  }
  // Subsequence ("mtg" in "meeting") — scored by how compact the match is.
  // Initials ("wps" → "Weekly Product Sync") get a strong fixed score; sparse
  // scatter matches ("acme" hitting 4 random letters of a long label) land
  // below MATCH_THRESHOLD instead of polluting the results.
  let ti = 0;
  let start = -1;
  let last = -1;
  let wordStartHits = 0;
  for (let i = 0; i < text.length && ti < tok.length; i++) {
    if (text[i] === tok[ti]) {
      if (ti === 0) start = i;
      if (i === 0 || /[^a-z0-9]/.test(text[i - 1])) wordStartHits++;
      last = i;
      ti++;
    }
  }
  if (ti !== tok.length) return 0;
  if (wordStartHits === tok.length) return 0.8;
  const span = last - start + 1;
  return 0.28 + 0.18 * (tok.length / span);
}

/** All tokens must match (AND); the result is the mean token score. */
function scoreText(tokens: string[], text: string): number {
  let total = 0;
  for (const tok of tokens) {
    const s = scoreToken(tok, text);
    if (s === 0) return 0;
    total += s;
  }
  return total / tokens.length;
}

const MATCH_THRESHOLD = 0.32;

/** Original-string [start, end) ranges of each token's first occurrence,
 *  merged — drives the bold highlight in result titles. */
function matchRanges(text: string, tokens: string[]): Array<[number, number]> {
  if (tokens.length === 0) return [];
  const folded = foldString(text);
  const ranges: Array<[number, number]> = [];
  for (const tok of tokens) {
    const idx = folded.text.indexOf(tok);
    if (idx === -1) continue;
    const start = folded.map[idx] ?? 0;
    const end =
      idx + tok.length < folded.map.length
        ? folded.map[idx + tok.length]
        : text.length;
    ranges.push([start, end]);
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else merged.push([r[0], r[1]]);
  }
  return merged;
}

function HighlightedText({ text, tokens }: { text: string; tokens: string[] }) {
  const ranges = matchRanges(text, tokens);
  if (ranges.length === 0) return <>{text}</>;
  const parts: ReactNode[] = [];
  let cursor = 0;
  ranges.forEach(([start, end], i) => {
    if (start > cursor) parts.push(text.slice(cursor, start));
    parts.push(
      <span key={i} className="font-semibold">
        {text.slice(start, end)}
      </span>
    );
    cursor = end;
  });
  if (cursor < text.length) parts.push(text.slice(cursor));
  return <>{parts}</>;
}

// ---------------------------------------------------------------------------
// Item model. Every row in the palette is one PaletteItem; groups are
// composed declaratively and rendered by a single row component.
// ---------------------------------------------------------------------------

type GroupId =
  | "actions"
  | "navigation"
  | "view"
  | "meetings"
  | "docs"
  | "people"
  | "tags"
  | "preferences";

const GROUP_ORDER: readonly GroupId[] = [
  "actions",
  "navigation",
  "view",
  "meetings",
  "docs",
  "people",
  "tags",
  "preferences",
];

const GROUP_CAP: Record<GroupId, number> = {
  actions: 99,
  navigation: 99,
  view: 99,
  meetings: 8,
  docs: 6,
  people: 5,
  tags: 6,
  preferences: 99,
};

const GROUP_LABEL_KEY: Record<GroupId, TranslationKey> = {
  actions: "palette.group.actions",
  navigation: "palette.group.navigation",
  view: "palette.group.view",
  meetings: "palette.group.meetings",
  docs: "palette.group.docs",
  people: "palette.group.people",
  tags: "palette.group.tags",
  preferences: "palette.group.preferences",
};

/** Sub-pages (Raycast-style): the root list links into focused option lists.
 *  Backspace on an empty input — or Escape — returns to the root. */
type Page =
  | "root"
  | "theme"
  | "palette"
  | "accent"
  | "density"
  | "fontScale"
  | "language";

const PAGE_LABEL_KEY: Record<Exclude<Page, "root">, TranslationKey> = {
  theme: "palette.page.theme",
  palette: "palette.page.palette",
  accent: "palette.page.accent",
  density: "palette.page.density",
  fontScale: "palette.page.fontScale",
  language: "palette.page.language",
};

interface PaletteItem {
  /** Stable unique id — doubles as the cmdk value (never label text, so
   *  ranking and selection survive re-labels and i18n). */
  id: string;
  group: GroupId;
  title: string;
  subtitle?: string;
  icon?: IconType;
  /** Custom leading visual (color swatches) — wins over `icon`. */
  visual?: ReactNode;
  /** Keycap captions, one per chip (e.g. ["⌘","⇧","R"]). */
  shortcut?: string[];
  /** Right-aligned text badge (e.g. where a search hit matched). */
  badge?: string;
  /** Right-aligned icon (e.g. pin marker on pinned meetings). */
  trailingIcon?: IconType;
  /** Sub-page launcher — renders a chevron and keeps the palette open. */
  chevron?: boolean;
  /** Current value marker on option rows. */
  checked?: boolean;
  /** Extra match terms (folded at build time). */
  keywords?: string[];
  /** Only surfaces once the user types (keeps the root list curated). */
  hideWhenEmpty?: boolean;
  /** Don't close the palette on select (sub-page launchers, live preview). */
  keepOpen?: boolean;
  perform: () => void | Promise<void>;
}

interface BuiltItem extends PaletteItem {
  fTitle: string;
  fSubtitle: string | null;
  fKeywords: string[];
}

function build(items: PaletteItem[]): BuiltItem[] {
  return items.map((it) => ({
    ...it,
    fTitle: foldString(it.title).text,
    fSubtitle: it.subtitle ? foldString(it.subtitle).text : null,
    fKeywords: (it.keywords ?? []).map((k) => foldString(k).text),
  }));
}

function scoreItem(tokens: string[], it: BuiltItem): number {
  let best = scoreText(tokens, it.fTitle);
  if (it.fSubtitle)
    best = Math.max(best, 0.7 * scoreText(tokens, it.fSubtitle));
  for (const k of it.fKeywords)
    best = Math.max(best, 0.85 * scoreText(tokens, k));
  return best;
}

// ---------------------------------------------------------------------------
// Static label tables
// ---------------------------------------------------------------------------

const SECTION_ICON: Record<SidebarSection, IconType> = {
  meetings: NotesIcon,
  tasks: ChecklistMinimalisticIcon,
  calendar: CalendarIcon,
  people: UsersGroupTwoRoundedIcon,
  git: BranchingPathsUpIcon,
  settings: SettingsIcon,
};

const SECTION_LABEL_KEY: Record<SidebarSection, TranslationKey> = {
  meetings: "nav.meetings",
  tasks: "nav.tasks",
  calendar: "nav.calendar",
  people: "nav.people",
  git: "nav.git",
  settings: "nav.settings",
};

const MEETING_TAB_LABEL_KEY: Record<MeetingTab, TranslationKey> = {
  summary: "meeting.tab.summary",
  bullets: "meeting.tab.bullets",
  transcript: "meeting.tab.transcript",
  tasks: "meeting.tab.tasks",
  scratchpad: "meeting.tab.scratchpad",
};

const MEETING_TAB_ICON: Record<MeetingTab, IconType> = {
  summary: NotesIcon,
  bullets: ListIcon,
  transcript: AlignLeftIcon,
  tasks: ChecklistMinimalisticIcon,
  scratchpad: PenIcon,
};

/** Mirrors SettingsView's tab keys — deep links via openSettingsSection. */
const SETTINGS_SECTIONS: ReadonlyArray<{
  key: string;
  labelKey: TranslationKey;
}> = [
  { key: "general", labelKey: "settings.section.general" },
  { key: "appearance", labelKey: "settings.section.appearance" },
  { key: "transcription", labelKey: "settings.section.transcription" },
  { key: "company-kb", labelKey: "settings.section.companyKb" },
  { key: "templates", labelKey: "settings.section.templates" },
  { key: "speakers", labelKey: "settings.section.speakers" },
  { key: "voice-library", labelKey: "settings.section.voiceLibrary" },
  { key: "calendar", labelKey: "settings.section.calendar" },
  { key: "claude-mcp", labelKey: "settings.section.claudeMcp" },
  { key: "about", labelKey: "settings.section.about" },
];

const THEME_LABEL_KEY: Record<"light" | "dark" | "system", TranslationKey> = {
  light: "settings.appearance.theme.light",
  dark: "settings.appearance.theme.dark",
  system: "settings.appearance.theme.system",
};

const DENSITY_LABEL_KEY: Record<Density, TranslationKey> = {
  compact: "settings.appearance.density.compact",
  default: "settings.appearance.density.default",
  comfortable: "settings.appearance.density.comfortable",
};

/** A language's own name is invariant — no i18n indirection. */
const LANGUAGE_LABEL: Record<DisplayLanguage, string> = {
  en: "English",
  fr: "Français",
  es: "Español",
  de: "Deutsch",
};

const MOD =
  typeof navigator !== "undefined" && /Mac|iP/i.test(navigator.platform)
    ? "⌘"
    : "Ctrl";

// ---------------------------------------------------------------------------
// Date / duration formatting for meeting rows
// ---------------------------------------------------------------------------

function formatWhen(ms: number, language: DisplayLanguage): string {
  const deltaMs = ms - Date.now();
  const abs = Math.abs(deltaMs);
  const rtf = new Intl.RelativeTimeFormat(language, { numeric: "auto" });
  if (abs < 3_600_000)
    return rtf.format(Math.round(deltaMs / 60_000), "minute");
  if (abs < 86_400_000)
    return rtf.format(Math.round(deltaMs / 3_600_000), "hour");
  if (abs < 7 * 86_400_000)
    return rtf.format(Math.round(deltaMs / 86_400_000), "day");
  const d = new Date(ms);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  return new Intl.DateTimeFormat(language, {
    day: "numeric",
    month: "short",
    ...(sameYear ? {} : { year: "numeric" }),
  }).format(d);
}

function formatDuration(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return "<1 min";
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h} h` : `${h} h ${m.toString().padStart(2, "0")}`;
}

function formatTimeRange(
  startMs: number,
  endMs: number,
  language: DisplayLanguage
): string {
  const fmt = new Intl.DateTimeFormat(language, {
    hour: "numeric",
    minute: "2-digit",
  });
  return `${fmt.format(new Date(startMs))} – ${fmt.format(new Date(endMs))}`;
}

// ---------------------------------------------------------------------------
// KB docs — flattened once per open from the same tree the sidebar renders.
// ---------------------------------------------------------------------------

interface DocEntry {
  path: string;
  name: string;
  /** Folder path relative to its section root ("" at the root). */
  dir: string;
  section: "company" | "personal";
}

function flattenKbFiles(
  nodes: KbTreeNode[],
  root: string,
  section: DocEntry["section"],
  out: DocEntry[]
): void {
  for (const node of nodes) {
    if (node.type === "file") {
      const rel = node.path.startsWith(root + "/")
        ? node.path.slice(root.length + 1)
        : node.name;
      const slash = rel.lastIndexOf("/");
      out.push({
        path: node.path,
        name: node.name.replace(/\.md$/i, ""),
        dir: slash === -1 ? "" : rel.slice(0, slash),
        section,
      });
    }
    if (node.children) flattenKbFiles(node.children, root, section, out);
  }
}

// ---------------------------------------------------------------------------
// Leading visuals for appearance options
// ---------------------------------------------------------------------------

function SplitSwatch({ light, dark }: { light: string; dark: string }) {
  return (
    <span
      aria-hidden
      className="flex size-4 shrink-0 overflow-hidden rounded-full border border-border"
    >
      <span className="h-full w-1/2" style={{ background: light }} />
      <span className="h-full w-1/2" style={{ background: dark }} />
    </span>
  );
}

function ColorDot({ color }: { color: string }) {
  return (
    <span
      aria-hidden
      className="size-4 shrink-0 rounded-full border border-border"
      style={{ background: color }}
    />
  );
}

const RAINBOW =
  "conic-gradient(oklch(0.6 0.2 0), oklch(0.6 0.2 60), oklch(0.6 0.2 120), oklch(0.6 0.2 180), oklch(0.6 0.2 240), oklch(0.6 0.2 300), oklch(0.6 0.2 360))";

// ---------------------------------------------------------------------------
// Shell — top-anchored popup with a light overlay so appearance options
// preview live on the app behind it (the stock DialogContent centers and
// dims at 80%, both wrong for a palette).
// ---------------------------------------------------------------------------

function PaletteShell({
  open,
  onOpenChange,
  title,
  description,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPortal>
        <DialogOverlay className="bg-black/25 supports-backdrop-filter:backdrop-blur-[2px]" />
        <BaseDialog.Popup
          data-slot="command-palette"
          className={cn(
            "fixed top-[14%] left-1/2 z-50 w-[min(640px,calc(100vw-2rem))] -translate-x-1/2",
            "overflow-hidden rounded-2xl border bg-popover text-popover-foreground shadow-2xl ring-1 ring-black/5 outline-none",
            "duration-100 data-open:animate-in data-open:fade-in-0 data-open:slide-in-from-top-2",
            "data-closed:animate-out data-closed:fade-out-0 data-closed:slide-out-to-top-2"
          )}
        >
          <DialogTitle className="sr-only">{title}</DialogTitle>
          <DialogDescription className="sr-only">
            {description}
          </DialogDescription>
          {children}
        </BaseDialog.Popup>
      </DialogPortal>
    </Dialog>
  );
}

export function CommandPalette() {
  const open = useScribe((s) => s.paletteOpen);
  const closePalette = useScribe((s) => s.closePalette);
  const t = useT();

  // Contents mount only while open: state (input, page, lazy fetches) resets
  // between opens and none of the data loads burden the app's initial render.
  return (
    <PaletteShell
      open={open}
      onOpenChange={(next) => {
        if (!next) closePalette();
      }}
      title={t("palette.openHint")}
      description={t("palette.placeholder")}
    >
      {open && <PaletteContents onClose={closePalette} />}
    </PaletteShell>
  );
}

// ---------------------------------------------------------------------------
// Contents
// ---------------------------------------------------------------------------

function PaletteContents({ onClose }: { onClose: () => void }) {
  const t = useT();
  const language = useLanguage();
  const [input, setInput] = useState("");
  const [page, setPage] = useState<Page>("root");

  // --- store state ---------------------------------------------------------
  const meetings = useScribe((s) => s.meetings);
  const allTags = useScribe((s) => s.allTags);
  const activeTagId = useScribe((s) => s.activeTagId);
  const activeSection = useScribe((s) => s.activeSection);
  const selectedId = useScribe((s) => s.selectedId);
  const activeTab = useScribe((s) => s.activeTab);
  const meetingTab = useScribe((s) => s.meetingTab);
  const recording = useScribe((s) => s.recording);
  const processing = useScribe((s) => s.processing);
  const terminalOpen = useScribe((s) => s.terminalOpen);
  const diffPanelOpen = useScribe((s) => s.diffPanelOpen);
  const kbConfigured = useScribe((s) => s.kbConfigured);
  const activeEvent = useScribe((s) => s.activeCalendarEvent);
  const searchResults = useScribe((s) => s.searchResults);
  const searching = useScribe((s) => s.searching);

  // --- store actions -------------------------------------------------------
  const selectMeeting = useScribe((s) => s.selectMeeting);
  const openDoc = useScribe((s) => s.openDoc);
  const setActiveSection = useScribe((s) => s.setActiveSection);
  const openSettingsSection = useScribe((s) => s.openSettingsSection);
  const setMeetingTab = useScribe((s) => s.setMeetingTab);
  const startRecording = useScribe((s) => s.startRecording);
  const stopRecording = useScribe((s) => s.stopRecording);
  const startRecordingForEvent = useScribe((s) => s.startRecordingForEvent);
  const openSpeakerPrompt = useScribe((s) => s.openSpeakerPrompt);
  const setPinned = useScribe((s) => s.setPinned);
  const closeTab = useScribe((s) => s.closeTab);
  const setActiveTag = useScribe((s) => s.setActiveTag);
  const setDisplayLanguage = useScribe((s) => s.setDisplayLanguage);
  const openFind = useScribe((s) => s.openFind);
  const toggleTerminal = useScribe((s) => s.toggleTerminal);
  const toggleDiffPanel = useScribe((s) => s.toggleDiffPanel);
  const refreshActiveView = useScribe((s) => s.refreshActiveView);
  const chooseKbFolder = useScribe((s) => s.chooseKbFolder);
  const runSearch = useScribe((s) => s.runSearch);
  const refreshActiveCalendarEvent = useScribe(
    (s) => s.refreshActiveCalendarEvent
  );

  // --- appearance hooks ----------------------------------------------------
  const { setTheme, theme } = useTheme();
  const themeKey: "light" | "dark" | "system" =
    theme === "light" || theme === "dark" ? theme : "system";
  const {
    palette,
    setPalette,
    density,
    setDensity,
    fontScale,
    setFontScale,
    zoom,
    setZoom,
  } = useAppearance();
  const { accent, customHue, setAccent } = useAccent();

  // --- lazy data: people, KB docs, fresh "happening now" event -------------
  const [people, setPeople] = useState<
    Array<{ id: string; display_name: string; email: string | null }>
  >([]);
  const [docs, setDocs] = useState<DocEntry[]>([]);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const p = await window.scribe.voice.listPeople();
        if (!cancelled) setPeople(p);
      } catch {
        /* palette works without people */
      }
    })();
    void (async () => {
      try {
        const tree = await window.scribe.llm.listKbTree();
        if (cancelled) return;
        const out: DocEntry[] = [];
        flattenKbFiles(tree.company, tree.companyRoot, "company", out);
        flattenKbFiles(tree.personal, tree.personalRoot, "personal", out);
        setDocs(out);
      } catch {
        /* palette works without the KB tree */
      }
    })();
    void refreshActiveCalendarEvent();
    return () => {
      cancelled = true;
    };
  }, [refreshActiveCalendarEvent]);

  // --- server-side meeting search (debounced into the store) ---------------
  useEffect(() => {
    if (page !== "root") return;
    const trimmed = input.trim();
    if (!trimmed) {
      void runSearch("");
      return;
    }
    const handle = window.setTimeout(() => {
      void runSearch(trimmed);
    }, 150);
    return () => window.clearTimeout(handle);
  }, [input, page, runSearch]);

  const tokens = useMemo(() => tokenize(input), [input]);
  const hasQuery = tokens.length > 0;

  function goRoot() {
    setPage("root");
    setInput("");
  }

  function enterPage(next: Exclude<Page, "root">) {
    setPage(next);
    setInput("");
  }

  // Escape inside a sub-page backs out instead of dismissing the dialog
  // (base-ui's escape listener sits above us in the bubble path, so stopping
  // propagation here is enough). Backspace on an empty input does the same.
  function onRootKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (page === "root") return;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      goRoot();
    } else if (e.key === "Backspace" && input === "") {
      e.preventDefault();
      goRoot();
    }
  }

  const run = (item: PaletteItem) => () => {
    void Promise.resolve(item.perform());
    if (!item.keepOpen) onClose();
  };

  // --- contextual facts shared by several items -----------------------------
  const activeMeeting: MeetingRow | null =
    activeTab?.kind === "meeting" && selectedId
      ? (meetings.find((m) => m.id === selectedId) ?? null)
      : null;

  const tabTitle = (tab: WorkspaceTab): string =>
    tab.kind === "meeting"
      ? (meetings.find((m) => m.id === tab.id)?.title ?? "")
      : (tab.path.split("/").pop() ?? tab.path).replace(/\.md$/i, "");

  // --- root items -----------------------------------------------------------
  const rootItems = useMemo<BuiltItem[]>(() => {
    if (page !== "root") return [];
    const items: PaletteItem[] = [];

    // ─ Actions
    if (!kbConfigured) {
      items.push({
        id: "action:choose-kb",
        group: "actions",
        title: t("palette.action.chooseKb"),
        subtitle: t("palette.action.chooseKb.sub"),
        icon: FolderWithFilesIcon,
        keywords: ["knowledge base", "kb", "vault", "folder", "dossier"],
        perform: () => void chooseKbFolder(),
      });
    }
    if (recording.kind === "idle") {
      items.push({
        id: "action:record",
        group: "actions",
        title: t("recording.start"),
        icon: RecordIcon,
        shortcut: [MOD, "⇧", "R"],
        keywords: ["record", "start", "capture", "enregistrer"],
        perform: () => startRecording(),
      });
      if (activeEvent) {
        items.push({
          id: "action:record-event",
          group: "actions",
          title: t("recording.startEvent", { title: activeEvent.title }),
          subtitle: formatTimeRange(
            activeEvent.start_at_ms,
            activeEvent.end_at_ms,
            language
          ),
          icon: RecordIcon,
          keywords: ["record", "event", "calendar", activeEvent.title],
          perform: () => startRecordingForEvent(activeEvent.id),
        });
      }
    } else if (recording.kind === "recording") {
      items.push({
        id: "action:stop",
        group: "actions",
        title: t("recording.stop"),
        icon: StopCircleIcon,
        shortcut: [MOD, "⇧", "R"],
        keywords: ["stop", "end", "recording", "arrêter"],
        perform: () => stopRecording(),
      });
    }
    if (
      activeMeeting &&
      processing.kind === "idle" &&
      !(
        recording.kind === "recording" &&
        recording.meetingId === activeMeeting.id
      )
    ) {
      // Routes through the shared speaker-count dialog — the palette must not
      // be a side door past the prompt (see SpeakerPromptState in the store).
      items.push({
        id: "action:process",
        group: "actions",
        title: t("palette.action.processMeeting"),
        subtitle: activeMeeting.title,
        icon: StarsIcon,
        keywords: [
          "process",
          "transcribe",
          "diarize",
          "notes",
          "generate",
          "traiter",
        ],
        perform: () => openSpeakerPrompt(activeMeeting.id, { kind: "process" }),
      });
    }
    if (activeMeeting) {
      items.push({
        id: activeMeeting.pinned ? "action:unpin" : "action:pin",
        group: "actions",
        title: t(
          activeMeeting.pinned ? "palette.action.unpin" : "palette.action.pin"
        ),
        subtitle: activeMeeting.title,
        // ponytail: Solar has no unpin glyph, so both states share the pin icon;
        // the row's title already says Pin vs Unpin.
        icon: PinIcon,
        keywords: ["pin", "favorite", "épingler"],
        hideWhenEmpty: true,
        perform: () => setPinned(activeMeeting.id, !activeMeeting.pinned),
      });
    }
    items.push({
      id: "action:find",
      group: "actions",
      title: t("palette.action.find"),
      icon: MagniferIcon,
      shortcut: [MOD, "F"],
      keywords: ["find", "search", "page", "rechercher"],
      perform: () => openFind(),
    });
    if (activeTagId) {
      items.push({
        id: "action:clear-tag",
        group: "actions",
        title: t("palette.action.clearTagFilter"),
        icon: FilterIcon,
        keywords: ["tag", "filter", "clear", "filtre"],
        perform: () => setActiveTag(null),
      });
    }
    if (activeTab) {
      items.push({
        id: "action:close-tab",
        group: "actions",
        title: t("palette.action.closeTab"),
        subtitle: tabTitle(activeTab),
        icon: Cancel01Icon,
        keywords: ["close", "tab", "fermer", "onglet"],
        hideWhenEmpty: true,
        perform: () => closeTab(activeTab),
      });
      items.push({
        id: "action:diff",
        group: "actions",
        title: t(
          diffPanelOpen ? "palette.action.diffClose" : "palette.action.diffOpen"
        ),
        icon: TransferHorizontalIcon,
        keywords: ["diff", "changes", "git", "modifications"],
        hideWhenEmpty: true,
        perform: () => toggleDiffPanel(),
      });
    }
    items.push({
      id: "action:terminal",
      group: "actions",
      title: t(
        terminalOpen
          ? "palette.action.terminalClose"
          : "palette.action.terminalOpen"
      ),
      icon: CodeSquareIcon,
      keywords: ["terminal", "shell", "console", "claude"],
      hideWhenEmpty: true,
      perform: () => toggleTerminal(),
    });
    items.push({
      id: "action:refresh",
      group: "actions",
      title: t("palette.action.refresh"),
      icon: RefreshIcon,
      keywords: ["refresh", "reload", "sync", "actualiser"],
      hideWhenEmpty: true,
      perform: () => void refreshActiveView(),
    });

    // ─ Navigation
    for (const section of [
      "meetings",
      "tasks",
      "calendar",
      "people",
      "git",
      "settings",
    ] as const) {
      if (section === activeSection) continue;
      items.push({
        id: `nav:${section}`,
        group: "navigation",
        title: t("palette.nav.goTo", { target: t(SECTION_LABEL_KEY[section]) }),
        icon: SECTION_ICON[section],
        keywords: ["go to", "open", "navigate", "aller"],
        perform: () => setActiveSection(section),
      });
    }
    for (const s of SETTINGS_SECTIONS) {
      items.push({
        id: `nav:settings:${s.key}`,
        group: "navigation",
        title: t("palette.nav.settingsSection", { section: t(s.labelKey) }),
        icon: SettingsIcon,
        keywords: ["settings", "preferences", "réglages", "options"],
        hideWhenEmpty: true,
        perform: () => openSettingsSection(s.key),
      });
    }

    // ─ View (meeting sub-tabs)
    if (activeTab?.kind === "meeting" && selectedId) {
      const shortcutFor: Partial<Record<MeetingTab, string[]>> = {
        summary: [MOD, "1"],
        transcript: [MOD, "2"],
        tasks: [MOD, "3"],
      };
      for (const tab of [
        "summary",
        "transcript",
        "tasks",
        "bullets",
        "scratchpad",
      ] as const) {
        if (tab === meetingTab) continue;
        items.push({
          id: `view:${tab}`,
          group: "view",
          title: t("palette.view.show", { tab: t(MEETING_TAB_LABEL_KEY[tab]) }),
          icon: MEETING_TAB_ICON[tab],
          shortcut: shortcutFor[tab],
          keywords: ["tab", "view", "show", "afficher"],
          perform: () => setMeetingTab(tab),
        });
      }
    }

    // ─ Docs / people / tags (surface on search only)
    const sectionLabel = {
      company: t("kbSection.company"),
      personal: t("kbSection.personal"),
    };
    for (const doc of docs) {
      items.push({
        id: `doc:${doc.path}`,
        group: "docs",
        title: doc.name,
        subtitle: doc.dir
          ? `${sectionLabel[doc.section]} · ${doc.dir}`
          : sectionLabel[doc.section],
        icon: FileIcon,
        hideWhenEmpty: true,
        perform: () => openDoc(doc.path),
      });
    }
    for (const p of people) {
      items.push({
        id: `person:${p.id}`,
        group: "people",
        title: p.display_name,
        subtitle: p.email ?? t("palette.person.hint"),
        icon: UsersGroupTwoRoundedIcon,
        hideWhenEmpty: true,
        perform: () => setActiveSection("people"),
      });
    }
    for (const tag of allTags) {
      items.push({
        id: `tag:${tag.id}`,
        group: "tags",
        title: tag.name,
        subtitle: t("palette.tag.hint"),
        icon: TagIcon,
        hideWhenEmpty: true,
        perform: () => {
          setActiveTag(tag.id);
          setActiveSection("meetings");
        },
      });
    }

    // ─ Preferences (launchers into sub-pages + zoom)
    items.push({
      id: "pref:theme",
      group: "preferences",
      title: t("palette.page.theme"),
      subtitle: t(THEME_LABEL_KEY[themeKey]),
      icon: themeKey === "dark" ? MoonIcon : SunIcon,
      chevron: true,
      keepOpen: true,
      keywords: [
        "theme",
        "dark",
        "light",
        "mode",
        "sombre",
        "clair",
        "oscuro",
        "dunkel",
      ],
      perform: () => enterPage("theme"),
    });
    items.push({
      id: "pref:palette",
      group: "preferences",
      title: t("palette.page.palette"),
      subtitle: t(
        PALETTES.find((p) => p.name === palette)?.i18nKey ??
          "settings.appearance.palette.default"
      ),
      icon: PaletteIcon,
      chevron: true,
      keepOpen: true,
      keywords: ["palette", "colors", "background", "couleurs", "fond"],
      perform: () => enterPage("palette"),
    });
    items.push({
      id: "pref:accent",
      group: "preferences",
      title: t("palette.page.accent"),
      subtitle:
        accent === "custom"
          ? t("settings.appearance.accent.custom")
          : t(`settings.appearance.accent.${accent}`),
      icon: WaterdropIcon,
      chevron: true,
      keepOpen: true,
      keywords: ["accent", "color", "primary", "couleur"],
      perform: () => enterPage("accent"),
    });
    items.push({
      id: "pref:density",
      group: "preferences",
      title: t("palette.page.density"),
      subtitle: t(DENSITY_LABEL_KEY[density]),
      icon: ListIcon,
      chevron: true,
      keepOpen: true,
      keywords: ["density", "spacing", "compact", "densité", "espacement"],
      perform: () => enterPage("density"),
    });
    items.push({
      id: "pref:font-scale",
      group: "preferences",
      title: t("palette.page.fontScale"),
      subtitle: `${Math.round(fontScale * 100)} %`,
      icon: TextIcon,
      chevron: true,
      keepOpen: true,
      keywords: ["font", "text", "size", "scale", "taille", "texte", "police"],
      perform: () => enterPage("fontScale"),
    });
    items.push({
      id: "pref:language",
      group: "preferences",
      title: t("palette.page.language"),
      subtitle: LANGUAGE_LABEL[language],
      icon: TranslationIcon,
      chevron: true,
      keepOpen: true,
      keywords: [
        "language",
        "langue",
        "idioma",
        "sprache",
        "english",
        "français",
        "español",
        "deutsch",
      ],
      perform: () => enterPage("language"),
    });
    items.push({
      id: "pref:zoom-in",
      group: "preferences",
      title: t("palette.action.zoomIn"),
      subtitle: `${Math.round(zoom * 100)} %`,
      icon: MagniferZoomInIcon,
      keepOpen: true,
      hideWhenEmpty: true,
      keywords: ["zoom", "bigger", "agrandir"],
      perform: () => setZoom(Math.min(MAX_ZOOM, zoom + ZOOM_STEP)),
    });
    items.push({
      id: "pref:zoom-out",
      group: "preferences",
      title: t("palette.action.zoomOut"),
      subtitle: `${Math.round(zoom * 100)} %`,
      icon: MagniferZoomOutIcon,
      keepOpen: true,
      hideWhenEmpty: true,
      keywords: ["zoom", "smaller", "réduire"],
      perform: () => setZoom(Math.max(MIN_ZOOM, zoom - ZOOM_STEP)),
    });
    items.push({
      id: "pref:zoom-reset",
      group: "preferences",
      title: t("palette.action.zoomReset"),
      icon: MagniferIcon,
      keepOpen: true,
      hideWhenEmpty: true,
      keywords: ["zoom", "reset", "100", "réinitialiser"],
      perform: () => setZoom(1),
    });

    return build(items);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    page,
    t,
    language,
    kbConfigured,
    recording,
    processing.kind,
    activeEvent,
    activeMeeting,
    activeTab,
    selectedId,
    meetingTab,
    activeSection,
    activeTagId,
    terminalOpen,
    diffPanelOpen,
    docs,
    people,
    allTags,
    themeKey,
    palette,
    accent,
    density,
    fontScale,
    zoom,
  ]);

  // Meetings: recents when idle, local fuzzy + server FTS merged when typing.
  const meetingRows = useMemo<BuiltItem[]>(() => {
    if (page !== "root") return [];
    const mkRow = (m: MeetingRow): PaletteItem => ({
      id: `meeting:${m.id}`,
      group: "meetings",
      title: m.title,
      subtitle: `${formatWhen(m.started_at_ms, language)}${
        m.duration_ms ? ` · ${formatDuration(m.duration_ms)}` : ""
      }`,
      icon: NotesIcon,
      trailingIcon: m.pinned ? PinIcon : undefined,
      perform: () => void selectMeeting(m.id),
    });

    if (!hasQuery) {
      const recents = [...meetings]
        .sort(
          (a, b) => b.pinned - a.pinned || b.started_at_ms - a.started_at_ms
        )
        .slice(0, 6);
      return build(recents.map(mkRow));
    }

    // Local titles match fuzzily (server FTS misses subsequences); server
    // hits add transcript/summary/tag matches with their provenance badge.
    const byId = new Map<string, PaletteItem>();
    for (const m of meetings) byId.set(m.id, mkRow(m));
    const rows: BuiltItem[] = [];
    const seen = new Set<string>();
    for (const hit of searchResults) {
      if (seen.has(hit.meeting_id)) continue;
      seen.add(hit.meeting_id);
      const base = byId.get(hit.meeting_id);
      rows.push(
        ...build([
          {
            ...(base ?? {
              id: `meeting:${hit.meeting_id}`,
              group: "meetings" as const,
              title: hit.title,
              icon: NotesIcon,
              perform: () => void selectMeeting(hit.meeting_id),
            }),
            subtitle: hit.snippet ?? base?.subtitle,
            badge: t(`palette.matchedIn.${hit.matched_in}`),
          },
        ])
      );
    }
    for (const m of meetings) {
      if (seen.has(m.id)) continue;
      rows.push(...build([byId.get(m.id)!]));
    }
    return rows;
  }, [page, hasQuery, meetings, searchResults, language, t, selectMeeting]);

  // --- sub-page items -------------------------------------------------------
  const pageItems = useMemo<BuiltItem[]>(() => {
    if (page === "root") return [];
    const items: PaletteItem[] = [];
    if (page === "theme") {
      const icons = {
        light: SunIcon,
        dark: MoonIcon,
        system: MonitorIcon,
      };
      for (const key of ["light", "dark", "system"] as const) {
        items.push({
          id: `theme:${key}`,
          group: "preferences",
          title: t(THEME_LABEL_KEY[key]),
          icon: icons[key],
          checked: themeKey === key,
          keepOpen: true,
          perform: () => setTheme(key),
        });
      }
    } else if (page === "palette") {
      for (const def of PALETTES) {
        items.push({
          id: `palette:${def.name}`,
          group: "preferences",
          title: t(def.i18nKey),
          visual: <SplitSwatch light={def.swatchLight} dark={def.swatchDark} />,
          checked: palette === def.name,
          keepOpen: true,
          perform: () => setPalette(def.name as PaletteName),
        });
      }
    } else if (page === "accent") {
      for (const def of ACCENTS) {
        items.push({
          id: `accent:${def.name}`,
          group: "preferences",
          title: t(`settings.appearance.accent.${def.name as AccentName}`),
          visual: <ColorDot color={def.swatch} />,
          checked: accent === def.name,
          keepOpen: true,
          perform: () => setAccent(def.name),
        });
      }
      // The free-hue slider lives in Settings → Appearance; selecting
      // "custom" with a hue already saved just re-applies it.
      items.push({
        id: "accent:custom",
        group: "preferences",
        title: t("settings.appearance.accent.custom"),
        subtitle: accent === "custom" ? `${Math.round(customHue)}°` : undefined,
        visual: <ColorDot color={RAINBOW} />,
        checked: accent === "custom",
        keywords: ["custom", "hue", "personnalisé"],
        perform: () => openSettingsSection("appearance"),
      });
    } else if (page === "density") {
      for (const d of DENSITIES) {
        items.push({
          id: `density:${d}`,
          group: "preferences",
          title: t(DENSITY_LABEL_KEY[d]),
          icon: ListIcon,
          checked: density === d,
          keepOpen: true,
          perform: () => setDensity(d),
        });
      }
    } else if (page === "fontScale") {
      for (
        let v = MIN_FONT_SCALE;
        v <= MAX_FONT_SCALE + 1e-6;
        v += FONT_SCALE_STEP
      ) {
        const step = Math.round(v * 100) / 100;
        items.push({
          id: `font-scale:${step}`,
          group: "preferences",
          title: `${Math.round(step * 100)} %`,
          icon: TextIcon,
          checked: Math.abs(fontScale - step) < 0.001,
          keepOpen: true,
          perform: () => setFontScale(step),
        });
      }
    } else if (page === "language") {
      for (const lang of ["en", "fr", "es", "de"] as const) {
        items.push({
          id: `lang:${lang}`,
          group: "preferences",
          title: LANGUAGE_LABEL[lang],
          icon: TranslationIcon,
          checked: language === lang,
          keepOpen: true,
          perform: () => void setDisplayLanguage(lang),
        });
      }
    }
    return build(items);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    page,
    t,
    themeKey,
    palette,
    accent,
    customHue,
    density,
    fontScale,
    language,
  ]);

  // --- assemble visible sections -------------------------------------------
  const sections = useMemo(() => {
    const source = page === "root" ? [...rootItems, ...meetingRows] : pageItems;

    let visible: Array<{ item: BuiltItem; score: number }>;
    if (!hasQuery) {
      visible = source
        .filter((it) => !it.hideWhenEmpty)
        .map((item) => ({ item, score: 0 }));
    } else {
      visible = [];
      for (const item of source) {
        // Server hits already passed FTS; give them a floor so a transcript
        // match can't be filtered out just because the words aren't in the
        // title, while a strong title match still outranks it.
        let score = scoreItem(tokens, item);
        if (item.badge && item.group === "meetings")
          score = Math.max(score, 0.6);
        if (score >= MATCH_THRESHOLD) visible.push({ item, score });
      }
    }

    const byGroup = new Map<
      GroupId,
      Array<{ item: BuiltItem; score: number }>
    >();
    for (const entry of visible) {
      const list = byGroup.get(entry.item.group) ?? [];
      list.push(entry);
      byGroup.set(entry.item.group, list);
    }

    const groups = GROUP_ORDER.filter((g) => byGroup.get(g)?.length).map(
      (g) => {
        let list = byGroup.get(g)!;
        if (hasQuery) list = [...list].sort((a, b) => b.score - a.score);
        return {
          id: g,
          best: list[0]?.score ?? 0,
          items: list.slice(0, GROUP_CAP[g]).map((e) => e.item),
        };
      }
    );
    // Idle: calm canonical order. Searching: best group first, canonical
    // order as the tiebreak — groups move as units, items never interleave.
    if (hasQuery) {
      groups.sort(
        (a, b) =>
          b.best - a.best ||
          GROUP_ORDER.indexOf(a.id) - GROUP_ORDER.indexOf(b.id)
      );
    }
    return groups;
  }, [page, rootItems, meetingRows, pageItems, hasQuery, tokens]);

  const groupHeading = (g: GroupId): string => {
    if (g === "meetings" && !hasQuery) return t("palette.group.recent");
    if (page !== "root") return t(PAGE_LABEL_KEY[page]);
    return t(GROUP_LABEL_KEY[g]);
  };

  return (
    <Command
      shouldFilter={false}
      loop
      onKeyDown={onRootKeyDown}
      className="[&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:py-1.5 [&_[cmdk-group-heading]]:text-[10px] [&_[cmdk-group-heading]]:font-medium [&_[cmdk-group-heading]]:tracking-wider [&_[cmdk-group-heading]]:text-muted-foreground [&_[cmdk-group-heading]]:uppercase [&_[cmdk-group]]:px-1 [&_[cmdk-group]:not([hidden])_~[cmdk-group]]:pt-1"
    >
      <div className="relative">
        <CommandInput
          value={input}
          onValueChange={setInput}
          className="pr-8"
          placeholder={
            page === "root"
              ? t("palette.placeholder")
              : t("palette.placeholder.sub")
          }
        />
        {searching && page === "root" && (
          <span
            aria-hidden
            className="absolute top-1/2 right-3 size-3.5 -translate-y-1/2 animate-spin rounded-full border-[1.5px] border-muted-foreground/30 border-t-muted-foreground"
          />
        )}
      </div>

      <CommandList>
        <CommandEmpty>
          {searching && hasQuery
            ? t("palette.searching")
            : t("palette.noResults", { query: input.trim() })}
        </CommandEmpty>

        {sections.map((group) => (
          <CommandGroup key={group.id} heading={groupHeading(group.id)}>
            {group.items.map((item) => (
              <CommandItem key={item.id} value={item.id} onSelect={run(item)}>
                {item.visual ??
                  (item.icon && (
                    <Icon icon={item.icon} className="size-4" />
                  ))}
                <span className="truncate text-sm">
                  <HighlightedText text={item.title} tokens={tokens} />
                </span>
                {item.subtitle && (
                  <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                    {item.subtitle}
                  </span>
                )}
                {(item.checked ||
                  item.badge ||
                  item.shortcut ||
                  item.chevron ||
                  item.trailingIcon) && (
                  <span className="ml-auto flex shrink-0 items-center gap-1 pl-2">
                    {item.checked ? (
                      <Icon
                        icon={Tick02Icon}
                        className="size-4 text-primary"
                      />
                    ) : item.badge ? (
                      <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] tracking-wide text-muted-foreground uppercase">
                        {item.badge}
                      </span>
                    ) : item.shortcut ? (
                      item.shortcut.map((key, i) => (
                        <kbd
                          key={i}
                          className="flex h-5 min-w-5 items-center justify-center rounded border bg-muted/60 px-1 font-sans text-[10px] text-muted-foreground"
                        >
                          {key}
                        </kbd>
                      ))
                    ) : item.chevron ? (
                      <Icon
                        icon={AltArrowRightIcon}
                        className="size-3.5 text-muted-foreground/60"
                      />
                    ) : item.trailingIcon ? (
                      <Icon
                        icon={item.trailingIcon}
                        className="size-3.5 text-muted-foreground/60"
                      />
                    ) : null}
                  </span>
                )}
              </CommandItem>
            ))}
          </CommandGroup>
        ))}
      </CommandList>

      <div className="flex h-9 items-center justify-between gap-2 border-t bg-muted/30 px-2 text-[11px] text-muted-foreground">
        {page === "root" ? (
          <span className="flex items-center gap-1.5 px-1.5 opacity-70">
            <Icon icon={CommandIcon} className="size-3" />
            Scribe
          </span>
        ) : (
          <button
            type="button"
            onClick={goRoot}
            className="flex items-center gap-1.5 rounded-md px-1.5 py-0.5 transition-colors hover:bg-muted hover:text-foreground"
          >
            <Icon icon={UndoLeftIcon} className="size-3" />
            {t(PAGE_LABEL_KEY[page])}
          </button>
        )}
        <span className="flex items-center gap-2.5">
          <FooterHint keys="↑↓" label={t("palette.hint.navigate")} />
          <FooterHint keys="↵" label={t("palette.hint.select")} />
          {page === "root" ? (
            <FooterHint keys="esc" label={t("palette.hint.close")} />
          ) : (
            <FooterHint keys="⌫" label={t("palette.hint.back")} />
          )}
        </span>
      </div>
    </Command>
  );
}

function FooterHint({ keys, label }: { keys: string; label: string }) {
  return (
    <span className="flex items-center gap-1">
      <kbd className="flex h-4 items-center rounded border bg-muted/60 px-1 font-sans text-[10px]">
        {keys}
      </kbd>
      {label}
    </span>
  );
}
