"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useTheme } from "next-themes";
import { useScribe } from "@/lib/store";
import { useT, type TranslateFn } from "@/lib/i18n";
import type { TranslationKey } from "@/lib/i18n/dictionaries";
import {
  ACCENTS,
  DEFAULT_ACCENT,
  swatchForHue,
  useAccent,
} from "@/lib/accent";
import {
  DEFAULT_DENSITY,
  DEFAULT_FONT_SCALE,
  DEFAULT_PALETTE,
  DEFAULT_RADIUS,
  DEFAULT_ZOOM,
  DENSITIES,
  FONT_SCALE_STEP,
  MAX_FONT_SCALE,
  MAX_ZOOM,
  MIN_FONT_SCALE,
  MIN_ZOOM,
  PALETTES,
  RADII,
  STYLESHEET_RADIUS_REM,
  useAppearance,
  ZOOM_STEP,
  type Density,
  type PaletteName,
  type RadiusChoice,
} from "@/lib/appearance";
import {
  DEFAULT_MONO_FONT,
  DEFAULT_UI_FONT,
  MONO_FONTS,
  resolveMonoStack,
  resolveUiStack,
  UI_FONTS,
  useFonts,
  type MonoFontChoice,
  type UiFontChoice,
} from "@/lib/fonts";
import type {
  AiLanguage,
  CalendarAccountPublic,
  ClaudeHandoffVariant,
  DisplayLanguage,
  NotesTemplate,
  VoiceLibraryRow,
} from "@/lib/scribe-global";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { ConfirmDialog } from "./confirm-dialog";
import { useSampleClipUrl } from "@/lib/voice-clip";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import {
  Icon,
  BugIcon,
  CalendarIcon,
  Cancel01Icon,
  CheckCircleIcon,
  CpuBoltIcon,
  FolderWithFilesIcon,
  InfoCircleIcon,
  MagicStickIcon,
  MicrophoneIcon,
  PaletteIcon,
  PauseIcon,
  PlayIcon,
  PlugCircleIcon,
  QuestionCircleIcon,
  RefreshIcon,
  SettingsIcon,
  TrashBinTrashIcon,
  UserSpeakIcon,
  UsersGroupTwoRoundedIcon,
} from "@/components/ui/icon";

type SectionKey =
  | "general"
  | "appearance"
  | "transcription"
  | "ai"
  | "company-kb"
  | "templates"
  | "speakers"
  | "voice-library"
  | "calendar"
  | "claude-mcp"
  | "about";

interface SectionDef {
  key: SectionKey;
  labelKey: TranslationKey;
  descriptionKey: TranslationKey;
  icon: typeof SettingsIcon;
}

const SECTIONS: SectionDef[] = [
  {
    key: "general",
    labelKey: "settings.section.general",
    descriptionKey: "settings.section.general.desc",
    icon: SettingsIcon,
  },
  {
    key: "appearance",
    labelKey: "settings.section.appearance",
    descriptionKey: "settings.section.appearance.desc",
    icon: PaletteIcon,
  },
  {
    key: "transcription",
    labelKey: "settings.section.transcription",
    descriptionKey: "settings.section.transcription.desc",
    icon: MicrophoneIcon,
  },
  {
    key: "ai",
    labelKey: "settings.section.ai",
    descriptionKey: "settings.section.ai.desc",
    icon: CpuBoltIcon,
  },
  {
    key: "company-kb",
    labelKey: "settings.section.companyKb",
    descriptionKey: "settings.section.companyKb.desc",
    icon: FolderWithFilesIcon,
  },
  {
    key: "templates",
    labelKey: "settings.section.templates",
    descriptionKey: "settings.section.templates.desc",
    icon: MagicStickIcon,
  },
  {
    key: "speakers",
    labelKey: "settings.section.speakers",
    descriptionKey: "settings.section.speakers.desc",
    icon: UserSpeakIcon,
  },
  {
    key: "voice-library",
    labelKey: "settings.section.voiceLibrary",
    descriptionKey: "settings.section.voiceLibrary.desc",
    icon: UsersGroupTwoRoundedIcon,
  },
  {
    key: "calendar",
    labelKey: "settings.section.calendar",
    descriptionKey: "settings.section.calendar.desc",
    icon: CalendarIcon,
  },
  {
    key: "claude-mcp",
    labelKey: "settings.section.claudeMcp",
    descriptionKey: "settings.section.claudeMcp.desc",
    icon: PlugCircleIcon,
  },
  {
    key: "about",
    labelKey: "settings.section.about",
    descriptionKey: "settings.section.about.desc",
    icon: InfoCircleIcon,
  },
];

export function SettingsView() {
  const [active, setActive] = useState<SectionKey>("general");
  const activeDef = SECTIONS.find((s) => s.key === active) ?? SECTIONS[0];
  const t = useT();
  const previousSection = useScribe((s) => s.previousSection);
  const setActiveSection = useScribe((s) => s.setActiveSection);
  const sectionRequest = useScribe((s) => s.settingsSectionRequest);
  const clearSectionRequest = useScribe((s) => s.clearSettingsSectionRequest);

  // Deep link from the command palette ("Settings: Appearance" …). One-shot:
  // apply the requested tab if it's a real one, then clear the request.
  useEffect(() => {
    if (!sectionRequest) return;
    if (SECTIONS.some((s) => s.key === sectionRequest)) {
      setActive(sectionRequest as SectionKey);
    }
    clearSectionRequest();
  }, [sectionRequest, clearSectionRequest]);

  function close() {
    setActiveSection(previousSection);
  }

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      // Don't fight Select / Dialog dismissals — they consume Escape and
      // call preventDefault(); only step in once nothing closer to the
      // event has handled it.
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (
        target?.isContentEditable ||
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT"
      ) {
        return;
      }
      e.preventDefault();
      close();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previousSection]);

  return (
    <div className="flex min-h-0 flex-1 overflow-hidden">
      <aside className="flex w-56 shrink-0 flex-col gap-px border-r bg-sidebar/40 py-4">
        <div className="px-4 pb-3">
          <h1 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            {t("settings.title")}
          </h1>
        </div>
        <nav
          role="tablist"
          aria-orientation="vertical"
          aria-label={t("settings.title")}
          className="flex flex-col gap-px px-2"
          onKeyDown={(e) => {
            if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
            e.preventDefault();
            const idx = SECTIONS.findIndex((s) => s.key === active);
            const delta = e.key === "ArrowDown" ? 1 : -1;
            const next =
              SECTIONS[(idx + delta + SECTIONS.length) % SECTIONS.length];
            setActive(next.key);
            e.currentTarget
              .querySelectorAll<HTMLButtonElement>('[role="tab"]')
              [SECTIONS.indexOf(next)]?.focus();
          }}
        >
          {SECTIONS.map((s) => {
            const isActive = active === s.key;
            return (
              <button
                key={s.key}
                type="button"
                role="tab"
                id={`settings-tab-${s.key}`}
                aria-selected={isActive}
                aria-controls="settings-tabpanel"
                tabIndex={isActive ? 0 : -1}
                onClick={() => setActive(s.key)}
                className={cn(
                  "flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-sm outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50",
                  isActive
                    ? "bg-sidebar-accent text-sidebar-foreground font-medium"
                    : "text-sidebar-foreground/75 hover:bg-sidebar-accent/60 hover:text-sidebar-foreground",
                )}
              >
                <Icon
                  icon={s.icon}
                  className={cn(
                    "size-4 shrink-0",
                    isActive
                      ? "text-sidebar-foreground"
                      : "text-sidebar-foreground/65",
                  )}
                />
                {t(s.labelKey)}
              </button>
            );
          })}
        </nav>
      </aside>

      <ScrollArea className="min-h-0 flex-1">
        <div
          role="tabpanel"
          id="settings-tabpanel"
          aria-labelledby={`settings-tab-${active}`}
          className="mx-auto flex w-full max-w-3xl flex-col gap-8 px-10 pb-16 pt-8"
        >
          <header className="flex items-start justify-between gap-4">
            <div className="flex flex-col gap-1">
              <h2 className="text-2xl font-bold tracking-tight">
                {t(activeDef.labelKey)}
              </h2>
              <p className="text-sm text-muted-foreground">
                {t(activeDef.descriptionKey)}
              </p>
            </div>
            <button
              type="button"
              onClick={close}
              aria-label={t("common.close")}
              title={`${t("common.close")} (Esc)`}
              className="inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Icon icon={Cancel01Icon} className="size-4" />
            </button>
          </header>

          {active === "general" && <GeneralSection />}
          {active === "appearance" && <AppearanceSection />}
          {active === "transcription" && (
            <>
              <TranscriptionModeCard />
              <TranscriptionSection />
            </>
          )}
          {active === "ai" && <AiProviderSection />}
          {active === "company-kb" && <CompanyKbSection />}
          {active === "templates" && <NotesTemplatesSection />}
          {active === "speakers" && <SpeakersSection />}
          {active === "voice-library" && <VoiceLibrarySection />}
          {active === "calendar" && <CalendarSection />}
          {active === "claude-mcp" && <ClaudeMcpSection />}
          {active === "about" && <AboutSection />}
        </div>
      </ScrollArea>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Section wrapper — a titled, bordered card.
// ---------------------------------------------------------------------------

function SettingCard({
  title,
  description,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-4 rounded-xl border bg-card p-6">
      <div className="flex flex-col gap-1">
        <h3 className="text-base font-semibold tracking-tight">{title}</h3>
        {description && (
          <p className="text-sm leading-snug text-muted-foreground">
            {description}
          </p>
        )}
      </div>
      <div className="flex flex-col gap-3">{children}</div>
    </section>
  );
}

function FieldRow({
  label,
  description,
  children,
}: {
  label: string;
  description?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex items-start justify-between gap-6 py-2">
      <div className="flex min-w-0 flex-col gap-0.5">
        <Label className="text-sm font-medium text-foreground">{label}</Label>
        {description && (
          <p className="text-[12px] leading-snug text-muted-foreground">
            {description}
          </p>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-2">{children}</div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// General
// ---------------------------------------------------------------------------

type ThemeChoice = "system" | "light" | "dark";

function ThemeRow() {
  const t = useT();
  const { theme, setTheme } = useTheme();
  const [mounted, setMounted] = useState(false);
  // next-themes resolves the active theme on the client; until the effect
  // fires, `theme` reflects the server default and would flicker the Select.
  useEffect(() => {
    setMounted(true);
  }, []);

  const value: ThemeChoice =
    theme === "light" || theme === "dark" ? theme : "system";

  return (
    <FieldRow
      label={t("settings.appearance.theme")}
      description={t("settings.appearance.theme.desc")}
    >
      {mounted ? (
        <Select
          value={value}
          onValueChange={(v) => setTheme((v as ThemeChoice) ?? "system")}
        >
          <SelectTrigger size="sm" className="min-w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="system">
              {t("settings.appearance.theme.system")}
            </SelectItem>
            <SelectItem value="light">
              {t("settings.appearance.theme.light")}
            </SelectItem>
            <SelectItem value="dark">
              {t("settings.appearance.theme.dark")}
            </SelectItem>
          </SelectContent>
        </Select>
      ) : (
        <Skeleton className="h-8 w-40" />
      )}
    </FieldRow>
  );
}

function AccentRow({
  accent,
  customHue,
  setAccent,
  setCustomHue,
}: ReturnType<typeof useAccent>) {
  const t = useT();
  const chipClass = (selected: boolean) =>
    cn(
      "size-6 rounded-full ring-offset-2 ring-offset-card transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
      selected ? "ring-2 ring-foreground" : "ring-1 ring-border hover:scale-110",
    );
  return (
    <>
      <FieldRow
        label={t("settings.appearance.accent")}
        description={t("settings.appearance.accent.desc")}
      >
        <div
          role="radiogroup"
          className="flex flex-wrap items-center justify-end gap-2"
        >
          {ACCENTS.map((opt) => (
            <button
              key={opt.name}
              type="button"
              role="radio"
              aria-checked={opt.name === accent}
              aria-label={t(
                `settings.appearance.accent.${opt.name}` as TranslationKey,
              )}
              onClick={() => setAccent(opt.name)}
              style={{ backgroundColor: opt.swatch }}
              className={chipClass(opt.name === accent)}
            />
          ))}
          <button
            type="button"
            role="radio"
            aria-checked={accent === "custom"}
            aria-label={t("settings.appearance.accent.custom")}
            title={t("settings.appearance.accent.custom")}
            onClick={() => setAccent("custom")}
            style={{
              background:
                "conic-gradient(oklch(0.6 0.21 0), oklch(0.6 0.21 60), oklch(0.6 0.21 120), oklch(0.6 0.21 180), oklch(0.6 0.21 240), oklch(0.6 0.21 300), oklch(0.6 0.21 360))",
            }}
            className={chipClass(accent === "custom")}
          />
        </div>
      </FieldRow>
      {accent === "custom" && (
        <div className="flex items-center gap-3 pb-1">
          <input
            type="range"
            min={0}
            max={360}
            step={1}
            value={Math.round(customHue)}
            onChange={(e) => setCustomHue(Number(e.target.value))}
            aria-label={t("settings.appearance.accent.custom")}
            className="scribe-hue-slider min-w-0 flex-1"
          />
          <span
            aria-hidden
            className="size-5 shrink-0 rounded-full ring-1 ring-border"
            style={{ backgroundColor: swatchForHue(customHue) }}
          />
          <span className="w-9 shrink-0 text-right font-mono text-xs tabular-nums text-muted-foreground">
            {Math.round(customHue)}°
          </span>
        </div>
      )}
    </>
  );
}

function PaletteRow({
  palette,
  onChange,
}: {
  palette: PaletteName;
  onChange: (name: PaletteName) => void;
}) {
  const t = useT();
  return (
    <div className="flex flex-col gap-2.5 py-2">
      <div className="flex flex-col gap-0.5">
        <Label className="text-sm font-medium text-foreground">
          {t("settings.appearance.palette")}
        </Label>
        <p className="text-[12px] leading-snug text-muted-foreground">
          {t("settings.appearance.palette.desc")}
        </p>
      </div>
      <div role="radiogroup" className="grid grid-cols-3 gap-2">
        {PALETTES.map((p) => {
          const selected = p.name === palette;
          return (
            <button
              key={p.name}
              type="button"
              role="radio"
              aria-checked={selected}
              onClick={() => onChange(p.name)}
              className={cn(
                "flex flex-col gap-1.5 rounded-lg border p-2 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                selected
                  ? "border-primary ring-1 ring-primary"
                  : "border-border hover:border-ring/60",
              )}
            >
              <span
                aria-hidden
                className="h-9 w-full rounded-md ring-1 ring-border ring-inset"
                style={{
                  background: `linear-gradient(115deg, ${p.swatchLight} 0%, ${p.swatchLight} 50%, ${p.swatchDark} 50%, ${p.swatchDark} 100%)`,
                }}
              />
              <span className="text-xs font-medium">{t(p.i18nKey)}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

// One font dropdown: presets (each rendered in its own face) plus a
// "Custom…" item that reveals a free-text family input. Used twice below —
// once for the interface font, once for monospace.
function FontPicker({
  label,
  description,
  options,
  value,
  custom,
  customPreview,
  onSelect,
  onCustomChange,
}: {
  label: string;
  description: ReactNode;
  options: readonly {
    key: string;
    label: string;
    i18nKey?: TranslationKey;
    stack: string;
  }[];
  value: string;
  custom: string;
  customPreview: string;
  onSelect: (value: string) => void;
  onCustomChange: (value: string) => void;
}) {
  const t = useT();
  return (
    <FieldRow label={label} description={description}>
      <div className="flex flex-col items-end gap-2">
        <Select value={value} onValueChange={(v) => onSelect(v ?? value)}>
          <SelectTrigger size="sm" className="min-w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {options.map((opt) => (
              <SelectItem
                key={opt.key}
                value={opt.key}
                style={{ fontFamily: opt.stack }}
              >
                {opt.i18nKey ? t(opt.i18nKey) : opt.label}
              </SelectItem>
            ))}
            <SelectItem value="custom">
              {t("settings.appearance.font.custom")}
            </SelectItem>
          </SelectContent>
        </Select>
        {value === "custom" && (
          <Input
            value={custom}
            onChange={(e) => onCustomChange(e.target.value)}
            placeholder={t("settings.appearance.font.customPlaceholder")}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            className="h-8 w-52 text-sm"
            style={{ fontFamily: customPreview }}
          />
        )}
      </div>
    </FieldRow>
  );
}

function FontRow({ fonts }: { fonts: ReturnType<typeof useFonts> }) {
  const t = useT();
  const {
    uiFont,
    uiFontCustom,
    monoFont,
    monoFontCustom,
    setUiFont,
    setUiCustom,
    setMonoFont,
    setMonoCustom,
  } = fonts;

  return (
    <>
      <FontPicker
        label={t("settings.appearance.fontUi")}
        description={t("settings.appearance.fontUi.desc")}
        options={UI_FONTS}
        value={uiFont}
        custom={uiFontCustom}
        customPreview={resolveUiStack("custom", uiFontCustom)}
        onSelect={(v) => setUiFont(v as UiFontChoice)}
        onCustomChange={setUiCustom}
      />
      <Separator />
      <FontPicker
        label={t("settings.appearance.fontMono")}
        description={t("settings.appearance.fontMono.desc")}
        options={MONO_FONTS}
        value={monoFont}
        custom={monoFontCustom}
        customPreview={resolveMonoStack("custom", monoFontCustom)}
        onSelect={(v) => setMonoFont(v as MonoFontChoice)}
        onCustomChange={setMonoCustom}
      />
    </>
  );
}

function FontSizeRow({
  value,
  onChange,
}: {
  value: number;
  onChange: (scale: number) => void;
}) {
  const t = useT();
  return (
    <FieldRow
      label={t("settings.appearance.fontSize")}
      description={t("settings.appearance.fontSize.desc")}
    >
      <input
        type="range"
        min={MIN_FONT_SCALE}
        max={MAX_FONT_SCALE}
        step={FONT_SCALE_STEP}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        aria-label={t("settings.appearance.fontSize")}
        className="w-36 accent-primary"
      />
      <span className="w-10 text-right font-mono text-xs tabular-nums text-muted-foreground">
        {Math.round(value * 100)}%
      </span>
    </FieldRow>
  );
}

function DensityRow({
  value,
  onChange,
}: {
  value: Density;
  onChange: (density: Density) => void;
}) {
  const t = useT();
  return (
    <FieldRow
      label={t("settings.appearance.density")}
      description={t("settings.appearance.density.desc")}
    >
      <Select
        value={value}
        onValueChange={(v) => onChange((v as Density) ?? value)}
      >
        <SelectTrigger size="sm" className="min-w-40">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {DENSITIES.map((d) => (
            <SelectItem key={d} value={d}>
              {t(`settings.appearance.density.${d}` as TranslationKey)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </FieldRow>
  );
}

function RadiusRow({
  value,
  onChange,
}: {
  value: RadiusChoice;
  onChange: (choice: RadiusChoice) => void;
}) {
  const t = useT();
  return (
    <FieldRow
      label={t("settings.appearance.radius")}
      description={t("settings.appearance.radius.desc")}
    >
      <div role="radiogroup" className="flex items-center gap-2">
        {RADII.map((r) => {
          const selected = r.key === value;
          // Scaled-down preview of the real --radius on a 32px square.
          const previewRem = (r.rem ?? STYLESHEET_RADIUS_REM) * 0.55;
          return (
            <button
              key={r.key}
              type="button"
              role="radio"
              aria-checked={selected}
              aria-label={t(r.i18nKey)}
              title={t(r.i18nKey)}
              onClick={() => onChange(r.key)}
              style={{ borderRadius: `${previewRem}rem` }}
              className={cn(
                "size-8 border-2 bg-muted/60 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                selected ? "border-primary" : "border-border hover:border-ring/70",
              )}
            />
          );
        })}
      </div>
    </FieldRow>
  );
}

function ZoomRow({
  value,
  onChange,
}: {
  value: number;
  onChange: (factor: number) => void;
}) {
  const t = useT();
  const pct = Math.round(value * 100);
  return (
    <FieldRow
      label={t("settings.appearance.zoom")}
      description={t("settings.appearance.zoom.desc")}
    >
      {pct !== 100 && (
        <Button size="sm" variant="ghost" onClick={() => onChange(DEFAULT_ZOOM)}>
          {t("common.reset")}
        </Button>
      )}
      <Button
        size="sm"
        variant="outline"
        className="size-8 px-0 font-mono"
        aria-label="−"
        disabled={value <= MIN_ZOOM}
        onClick={() => onChange(value - ZOOM_STEP)}
      >
        −
      </Button>
      <span className="w-12 text-center font-mono text-xs tabular-nums text-muted-foreground">
        {pct}%
      </span>
      <Button
        size="sm"
        variant="outline"
        className="size-8 px-0 font-mono"
        aria-label="+"
        disabled={value >= MAX_ZOOM}
        onClick={() => onChange(value + ZOOM_STEP)}
      >
        +
      </Button>
    </FieldRow>
  );
}

function CustomCssRow({
  value,
  onChange,
}: {
  value: string;
  onChange: (css: string) => void;
}) {
  const t = useT();
  const [draft, setDraft] = useState(value);
  const [touched, setTouched] = useState(false);
  // Follow the stored value until the user edits (hydration lands after the
  // first render); after Apply we go back to following it.
  useEffect(() => {
    if (!touched) setDraft(value);
  }, [value, touched]);
  const dirty = draft !== value;
  return (
    <div className="flex flex-col gap-2 py-2">
      <div className="flex flex-col gap-0.5">
        <Label className="text-sm font-medium text-foreground">
          {t("settings.appearance.customCss")}
        </Label>
        <p className="text-[12px] leading-snug text-muted-foreground">
          {t("settings.appearance.customCss.desc")}
        </p>
      </div>
      <Textarea
        value={draft}
        onChange={(e) => {
          setTouched(true);
          setDraft(e.target.value);
        }}
        placeholder={"body { letter-spacing: 0.01em; }"}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        className="min-h-32 font-mono text-xs"
      />
      <div className="flex justify-end">
        <Button
          size="sm"
          disabled={!dirty}
          onClick={() => {
            onChange(draft);
            setTouched(false);
          }}
        >
          {t("settings.appearance.customCss.apply")}
        </Button>
      </div>
    </div>
  );
}

function AppearanceSection() {
  const t = useT();
  const { setTheme } = useTheme();
  const accent = useAccent();
  const fonts = useFonts();
  const appearance = useAppearance();
  const sidebarWidth = useScribe((s) => s.sidebarWidth);
  const setSidebarWidth = useScribe((s) => s.setSidebarWidth);
  const persistSidebarWidth = useScribe((s) => s.persistSidebarWidth);

  function resetAll() {
    setTheme("system");
    accent.setAccent(DEFAULT_ACCENT);
    // Custom names first: setUiFont/setMonoFont win the final DOM write.
    fonts.setUiCustom("");
    fonts.setUiFont(DEFAULT_UI_FONT);
    fonts.setMonoCustom("");
    fonts.setMonoFont(DEFAULT_MONO_FONT);
    appearance.setPalette(DEFAULT_PALETTE);
    appearance.setFontScale(DEFAULT_FONT_SCALE);
    appearance.setDensity(DEFAULT_DENSITY);
    appearance.setRadius(DEFAULT_RADIUS);
    appearance.setZoom(DEFAULT_ZOOM);
    appearance.setCustomCss("");
    setSidebarWidth(288);
    persistSidebarWidth();
  }

  return (
    <div className="flex flex-col gap-6">
      <SettingCard
        title={t("settings.appearance.card.theme")}
        description={t("settings.appearance.card.theme.desc")}
      >
        <ThemeRow />
        <Separator />
        <PaletteRow
          palette={appearance.palette}
          onChange={appearance.setPalette}
        />
        <Separator />
        <AccentRow {...accent} />
      </SettingCard>

      <SettingCard
        title={t("settings.appearance.card.typography")}
        description={t("settings.appearance.card.typography.desc")}
      >
        <FontRow fonts={fonts} />
        <Separator />
        <FontSizeRow
          value={appearance.fontScale}
          onChange={appearance.setFontScale}
        />
      </SettingCard>

      <SettingCard
        title={t("settings.appearance.card.layout")}
        description={t("settings.appearance.card.layout.desc")}
      >
        <DensityRow
          value={appearance.density}
          onChange={appearance.setDensity}
        />
        <Separator />
        <RadiusRow value={appearance.radius} onChange={appearance.setRadius} />
        <Separator />
        <ZoomRow value={appearance.zoom} onChange={appearance.setZoom} />
        <Separator />
        <FieldRow
          label={t("settings.appearance.sidebarWidth")}
          description={t("settings.appearance.sidebarWidth.desc")}
        >
          <span className="font-mono text-xs tabular-nums text-muted-foreground">
            {sidebarWidth}px
          </span>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setSidebarWidth(288);
              persistSidebarWidth();
            }}
          >
            {t("common.reset")}
          </Button>
        </FieldRow>
      </SettingCard>

      <SettingCard
        title={t("settings.appearance.card.advanced")}
        description={t("settings.appearance.card.advanced.desc")}
      >
        <CustomCssRow
          value={appearance.customCss}
          onChange={appearance.setCustomCss}
        />
        <Separator />
        <FieldRow
          label={t("settings.appearance.reset")}
          description={t("settings.appearance.reset.desc")}
        >
          <Button size="sm" variant="outline" onClick={resetAll}>
            {t("common.reset")}
          </Button>
        </FieldRow>
      </SettingCard>
    </div>
  );
}

function GeneralSection() {
  return (
    <div className="flex flex-col gap-6">
      <LanguageSection />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Language preferences (display + AI)
// ---------------------------------------------------------------------------

const DISPLAY_LANGUAGE_OPTIONS: Array<{
  value: DisplayLanguage;
  label: string;
}> = [
  { value: "en", label: "English" },
  { value: "fr", label: "Français" },
  { value: "es", label: "Español" },
  { value: "de", label: "Deutsch" },
];

function aiLanguageOptions(t: TranslateFn): Array<{
  value: AiLanguage;
  label: string;
}> {
  return [
    { value: "auto", label: t("settings.language.auto") },
    { value: "en", label: "English" },
    { value: "fr", label: "Français" },
    { value: "es", label: "Español" },
    { value: "de", label: "Deutsch" },
  ];
}

function LanguageSection() {
  const t = useT();
  const display = useScribe((s) => s.displayLanguage);
  const setDisplayLanguage = useScribe((s) => s.setDisplayLanguage);
  const [ai, setAi] = useState<AiLanguage | null>(null);

  useEffect(() => {
    let alive = true;
    void window.scribe.settings.getAiLanguage().then((a) => {
      if (alive) setAi(a);
    });
    return () => {
      alive = false;
    };
  }, []);

  async function onDisplayChange(value: DisplayLanguage) {
    await setDisplayLanguage(value);
  }

  async function onAiChange(value: AiLanguage) {
    setAi(value);
    await window.scribe.settings.setAiLanguage(value);
  }

  const aiOpts = aiLanguageOptions(t);

  return (
    <SettingCard
      title={t("settings.language.title")}
      description={t("settings.language.desc")}
    >
      <FieldRow
        label={t("settings.language.display")}
        description={t("settings.language.display.desc")}
      >
        <Select
          value={display}
          onValueChange={(v) => void onDisplayChange(v as DisplayLanguage)}
        >
          <SelectTrigger size="sm" className="min-w-40">
            <SelectValue placeholder={t("settings.language.placeholder")} />
          </SelectTrigger>
          <SelectContent>
            {DISPLAY_LANGUAGE_OPTIONS.map((opt) => (
              <SelectItem key={opt.value} value={opt.value}>
                {opt.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </FieldRow>
      <Separator />
      <FieldRow
        label={t("settings.language.ai")}
        description={t("settings.language.ai.desc")}
      >
        {ai === null ? (
          // Don't mount the Select until we have a real value — Base UI errors
          // if the value transitions from undefined (uncontrolled) to defined
          // (controlled) on the first fetch.
          <Skeleton className="h-8 w-40" />
        ) : (
          <Select
            value={ai}
            onValueChange={(v) => void onAiChange(v as AiLanguage)}
          >
            <SelectTrigger size="sm" className="min-w-40">
              <SelectValue placeholder={t("settings.language.placeholder")} />
            </SelectTrigger>
            <SelectContent>
              {aiOpts.map((opt) => (
                <SelectItem key={opt.value} value={opt.value}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </FieldRow>
    </SettingCard>
  );
}

// ---------------------------------------------------------------------------
// Transcription engine (WhisperX)
// ---------------------------------------------------------------------------

type InstallState =
  | { kind: "unknown" }
  | { kind: "not-installed" }
  | { kind: "installing"; lines: string[] }
  | { kind: "installed"; versions?: Record<string, string> }
  | { kind: "error"; message: string };

/** How meetings are captured: record locally (WhisperX) or import a Google
 *  Meet transcript. Purely a UI default — both paths stay available. Moved here
 *  from the top bar so the chrome stays minimal. */
function TranscriptionModeCard() {
  const t = useT();
  const transcriptionMode = useScribe((s) => s.transcriptionMode);
  const setTranscriptionMode = useScribe((s) => s.setTranscriptionMode);
  return (
    <SettingCard
      title={t("topbar.transcription.label")}
      description={t("settings.transcription.mode.desc")}
    >
      <Select
        value={transcriptionMode}
        onValueChange={(v) =>
          v && void setTranscriptionMode(v as "local" | "online")
        }
      >
        <SelectTrigger size="sm" className="min-w-56">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="local">
            {t("topbar.transcription.local")}
          </SelectItem>
          <SelectItem value="online">
            {t("topbar.transcription.online")}
          </SelectItem>
        </SelectContent>
      </Select>
    </SettingCard>
  );
}

function TranscriptionSection() {
  const t = useT();
  const [state, setState] = useState<InstallState>({ kind: "unknown" });
  const tailRef = useRef<HTMLDivElement>(null);

  async function refresh() {
    let installed = false;
    try {
      installed = await window.scribe.whisperx.isInstalled();
    } catch (err) {
      setState({
        kind: "error",
        message: `isInstalled failed: ${err instanceof Error ? err.message : String(err)}`,
      });
      return;
    }
    if (!installed) {
      setState({ kind: "not-installed" });
      return;
    }
    try {
      const st = await window.scribe.whisperx.selftest();
      if (st.ok) setState({ kind: "installed", versions: st.versions });
      else setState({ kind: "error", message: st.error });
    } catch (err) {
      setState({
        kind: "error",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
  }, []);

  useEffect(() => {
    return window.scribe.whisperx.onInstallProgress((p) => {
      setState((cur) => {
        if (cur.kind !== "installing") return cur;
        const next = [...cur.lines, `[${p.stage}] ${p.line ?? ""}`].slice(-200);
        return { kind: "installing", lines: next };
      });
      requestAnimationFrame(() => {
        tailRef.current?.scrollTo({
          top: tailRef.current.scrollHeight,
          behavior: "smooth",
        });
      });
    });
  }, []);

  async function onInstall() {
    setState({ kind: "installing", lines: [] });
    try {
      await window.scribe.whisperx.install();
      await refresh();
    } catch (err) {
      setState({
        kind: "error",
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return (
    <SettingCard
      title={t("settings.whisperx.title")}
      description={t("settings.whisperx.desc")}
    >
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-sm">
          <StatusDot state={state} />
          <StatusLabel state={state} />
        </div>
        {state.kind === "not-installed" && (
          <Button size="sm" onClick={onInstall}>
            {t("settings.whisperx.install")}
          </Button>
        )}
        {state.kind === "installed" && (
          <Button size="sm" variant="outline" onClick={onInstall}>
            {t("settings.whisperx.reinstall")}
          </Button>
        )}
        {state.kind === "error" && (
          <Button size="sm" variant="outline" onClick={onInstall}>
            {t("settings.whisperx.retry")}
          </Button>
        )}
      </div>

      {state.kind === "installing" && (
        <div
          ref={tailRef}
          className="h-44 overflow-y-auto rounded-md border bg-muted/50 p-2 font-mono text-[11px] leading-relaxed"
        >
          {state.lines.map((l, i) => (
            <div key={i} className="truncate text-muted-foreground">
              {l}
            </div>
          ))}
          {state.lines.length === 0 && (
            <div className="text-muted-foreground">
              {t("settings.whisperx.preparing")}
            </div>
          )}
        </div>
      )}

      {state.kind === "error" && (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive">
          {state.message}
        </div>
      )}

      {state.kind === "installed" && state.versions && (
        <div className="grid grid-cols-2 gap-x-6 gap-y-1 rounded-md border bg-muted/30 p-3 font-mono text-[11px]">
          {Object.entries(state.versions).map(([k, v]) => (
            <div key={k} className="flex justify-between truncate gap-3">
              <span className="text-muted-foreground">{k}</span>
              <span className="truncate text-right">{v}</span>
            </div>
          ))}
        </div>
      )}
    </SettingCard>
  );
}

function StatusDot({ state }: { state: InstallState }) {
  const cls = (() => {
    switch (state.kind) {
      case "installed":
        return "bg-emerald-500";
      case "installing":
        return "bg-blue-500 animate-pulse";
      case "error":
        return "bg-destructive";
      case "not-installed":
        return "bg-amber-500";
      default:
        return "bg-muted-foreground";
    }
  })();
  return <span className={cn("size-1.5 rounded-full", cls)} />;
}

function StatusLabel({ state }: { state: InstallState }) {
  const t = useT();
  switch (state.kind) {
    case "installed":
      return <span>{t("settings.whisperx.status.installed")}</span>;
    case "installing":
      return <span>{t("settings.whisperx.status.installing")}</span>;
    case "not-installed":
      return <span>{t("settings.whisperx.status.notInstalled")}</span>;
    case "error":
      return <span>{t("settings.whisperx.status.error")}</span>;
    default:
      return (
        <span className="text-muted-foreground">
          {t("settings.whisperx.status.checking")}
        </span>
      );
  }
}

// ---------------------------------------------------------------------------
// AI notes — generation happens outside the app via the Claude Code handoff
// ---------------------------------------------------------------------------

interface ProviderConfig {
  claude_code_handoff_variant: ClaudeHandoffVariant;
}

function AiProviderSection() {
  const t = useT();
  // Raise the copy-command dialog for "Preview" in the handoff section.
  const openHandoff = useScribe((s) => s.openHandoff);
  const selectedMeetingId = useScribe((s) => s.selectedId);
  const [cfg, setCfg] = useState<ProviderConfig | null>(null);

  async function refresh() {
    const next = await window.scribe.llm.getProviderConfig();
    setCfg(next);
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
  }, []);

  async function changeHandoffVariant(variant: ClaudeHandoffVariant) {
    await window.scribe.llm.setClaudeCodeHandoffConfig({ variant });
    await refresh();
  }

  if (!cfg) {
    return (
      <SettingCard title={t("settings.ai.title")} description={t("settings.ai.desc")}>
        <Skeleton className="h-32 w-full" />
      </SettingCard>
    );
  }

  return (
    <SettingCard
      title={t("settings.ai.title")}
      description={t("settings.ai.desc")}
    >
      {/* Notes are generated outside the app: the user runs the copied command
          in Claude Code / the desktop app (or the scribe MCP writes the note).
          The app never spawns an LLM — this only configures the handoff command
          style and previews it. */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-0.5">
          <Label className="text-sm font-medium text-foreground">
            {t("settings.ai.claudeCodeHandoff.title")}
          </Label>
          <p className="text-[12px] leading-snug text-muted-foreground">
            {t("settings.ai.claudeCodeHandoff.desc")}
          </p>
        </div>
        <FieldRow
          label={t("settings.ai.claudeCodeHandoff.variant")}
          description={t("settings.ai.claudeCodeHandoff.variantDesc")}
        >
          <Select
            value={cfg.claude_code_handoff_variant}
            onValueChange={(v) =>
              v && void changeHandoffVariant(v as ClaudeHandoffVariant)
            }
          >
            <SelectTrigger size="sm" className="min-w-56">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="cli">{t("claudeCode.variantCli")}</SelectItem>
              <SelectItem value="desktop">
                {t("claudeCode.variantDesktop")}
              </SelectItem>
            </SelectContent>
          </Select>
        </FieldRow>
        <FieldRow
          label={t("settings.ai.claudeCodeHandoff.preview")}
          description={t("settings.ai.claudeCodeHandoff.previewDesc")}
        >
          <Button
            size="sm"
            variant="outline"
            disabled={!selectedMeetingId}
            onClick={() => selectedMeetingId && openHandoff(selectedMeetingId)}
          >
            {selectedMeetingId
              ? t("settings.ai.claudeCodeHandoff.previewBtn")
              : t("settings.ai.claudeCodeHandoff.previewNoMeeting")}
          </Button>
        </FieldRow>
      </div>
    </SettingCard>
  );
}

/**
 * "Check folder" action — validates the KB path the user typed in by
 * doing a bounded fs walk on the main process side. Render-side state so
 * it can fire against the in-flight draft (not the persisted value), and
 * so each Settings open starts fresh.
 */
type CompanyKbStatus = Awaited<
  ReturnType<typeof window.scribe.llm.getCompanyKbStatus>
>;

function CompanyKbStatusLine({
  status,
}: {
  status: CompanyKbStatus | null;
}) {
  const t = useT();
  if (!status) {
    return <span className="text-[12px] text-muted-foreground">…</span>;
  }
  if (!status.configured) {
    return (
      <span className="text-[12px] text-muted-foreground">
        {t("settings.ai.companyKb.notConfigured")}
      </span>
    );
  }
  const parts: string[] = [];
  if (status.conflicted.length) {
    parts.push(t("settings.ai.companyKb.conflict"));
  } else if (status.ahead || status.behind) {
    parts.push(`↑${status.ahead} ↓${status.behind}`);
  } else if (status.cloned) {
    parts.push(t("settings.ai.companyKb.upToDate"));
  }
  if (status.dirty) parts.push(t("settings.ai.companyKb.localChanges"));
  const last = status.lastPullMs
    ? new Date(status.lastPullMs).toLocaleString()
    : t("settings.ai.companyKb.never");
  return (
    <div className="flex min-w-0 flex-col gap-0.5 text-[12px] text-muted-foreground">
      <span className="truncate">
        {status.branch ? `${status.branch} · ` : ""}
        {parts.join(" · ")}
      </span>
      {status.lastError ? (
        <span className="truncate text-destructive">
          {t("settings.ai.companyKb.errorPrefix")} {status.lastError}
        </span>
      ) : (
        <span className="truncate">
          {t("settings.ai.companyKb.lastSync")} {last}
        </span>
      )}
    </div>
  );
}

/** Configure + sync the git-backed company knowledge base. Rendered under the
 *  KB folder field for the Claude Code provider.
 *  See electron/services/kb-git.ts. */
function CompanyKbSection() {
  const t = useT();
  const [status, setStatus] = useState<CompanyKbStatus | null>(null);
  const [urlDraft, setUrlDraft] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    void window.scribe.llm.getCompanyKbStatus().then((s) => {
      if (!alive) return;
      setStatus(s);
      setUrlDraft(s.companyPath ?? "");
    });
    return () => {
      alive = false;
    };
  }, []);

  async function run(op: () => Promise<CompanyKbStatus>) {
    setBusy(true);
    try {
      setStatus(await op());
      // Keep the global gate (Start button / banner) in sync when the KB folder
      // is connected or cleared from here.
      void useScribe.getState().refreshKbStatus();
    } finally {
      setBusy(false);
    }
  }

  const connect = () => {
    const url = urlDraft.trim();
    if (url) void run(() => window.scribe.llm.setCompanyKbPath(url));
  };
  const pickFolder = () =>
    void (async () => {
      const picked = await window.scribe.llm.pickKbFolder();
      if (!picked) return;
      setUrlDraft(picked);
      await run(() => window.scribe.llm.setCompanyKbPath(picked));
    })();
  const disconnect = () =>
    void run(async () => {
      const s = await window.scribe.llm.clearCompanyKbPath();
      setUrlDraft("");
      return s;
    });

  return (
    <SettingCard
      title={t("settings.ai.companyKb.label")}
      description={t("settings.ai.companyKb.desc")}
    >
      <FieldRow
        label={t("settings.ai.companyKb.repoLabel")}
        description={status?.root ?? undefined}
      >
        <div className="flex items-center gap-2">
          <Input
            className="w-72"
            value={urlDraft}
            onChange={(e) => setUrlDraft(e.target.value)}
            placeholder={t("settings.ai.companyKb.repoPlaceholder")}
            spellCheck={false}
            autoCapitalize="off"
            disabled={busy}
          />
          <Button size="sm" variant="outline" onClick={pickFolder} disabled={busy}>
            {t("kbGate.chooseFolder")}
          </Button>
        </div>
      </FieldRow>
      <div className="flex items-center justify-between gap-3 py-1">
        <CompanyKbStatusLine status={status} />
        <div className="flex shrink-0 items-center gap-2">
          {status?.configured ? (
            <Button
              size="sm"
              variant="outline"
              onClick={disconnect}
              disabled={busy}
            >
              {t("settings.ai.companyKb.disconnect")}
            </Button>
          ) : (
            <Button
              size="sm"
              onClick={connect}
              disabled={busy || !urlDraft.trim()}
            >
              {busy
                ? t("settings.ai.companyKb.busy")
                : t("settings.ai.companyKb.connect")}
            </Button>
          )}
        </div>
      </div>
    </SettingCard>
  );
}

// ---------------------------------------------------------------------------
// Notes templates — persona/focus presets for the LLM prompt
// ---------------------------------------------------------------------------

interface TemplatesState {
  templates: NotesTemplate[];
  defaultId: string;
}

function NotesTemplatesSection() {
  const t = useT();
  const [state, setState] = useState<TemplatesState | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftInstructions, setDraftInstructions] = useState("");
  const [draftName, setDraftName] = useState("");
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [newInstructions, setNewInstructions] = useState("");

  async function refresh() {
    const next = await window.scribe.templates.list();
    setState(next);
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
  }, []);

  function startEdit(tpl: NotesTemplate) {
    setEditingId(tpl.id);
    setDraftInstructions(tpl.instructions);
    setDraftName(tpl.name);
  }

  function cancelEdit() {
    setEditingId(null);
    setDraftInstructions("");
    setDraftName("");
  }

  async function saveEdit(tpl: NotesTemplate) {
    const patch: { name?: string; instructions?: string } = {
      instructions: draftInstructions,
    };
    if (!tpl.builtin && draftName.trim() !== tpl.name) {
      patch.name = draftName;
    }
    await window.scribe.templates.update(tpl.id, patch);
    await refresh();
    cancelEdit();
  }

  async function resetBuiltin(tpl: NotesTemplate) {
    await window.scribe.templates.reset(tpl.id);
    await refresh();
    cancelEdit();
  }

  async function deleteCustom(tpl: NotesTemplate) {
    if (!window.confirm(t("settings.templates.confirmDelete"))) return;
    await window.scribe.templates.delete(tpl.id);
    await refresh();
    if (editingId === tpl.id) cancelEdit();
  }

  async function changeDefault(id: string) {
    await window.scribe.templates.setDefault(id);
    await refresh();
  }

  async function createTemplate() {
    if (!newName.trim() || !newInstructions.trim()) return;
    await window.scribe.templates.create({
      name: newName,
      instructions: newInstructions,
    });
    setNewName("");
    setNewInstructions("");
    setCreating(false);
    await refresh();
  }

  if (!state) {
    return (
      <SettingCard
        title={t("settings.templates.title")}
        description={t("settings.templates.desc")}
      >
        <Skeleton className="h-40 w-full" />
      </SettingCard>
    );
  }

  const customs = state.templates.filter((tpl) => !tpl.builtin);
  const builtins = state.templates.filter((tpl) => tpl.builtin);

  return (
    <SettingCard
      title={t("settings.templates.title")}
      description={t("settings.templates.desc")}
    >
      <FieldRow
        label={t("settings.templates.default")}
        description={t("settings.templates.default.desc")}
      >
        <Select
          value={state.defaultId}
          onValueChange={(v) => v && void changeDefault(v)}
        >
          <SelectTrigger size="sm" className="min-w-56">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {state.templates.map((tpl) => (
              <SelectItem key={tpl.id} value={tpl.id}>
                {tpl.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </FieldRow>

      <Separator />

      <div className="flex flex-col gap-2">
        {builtins.map((tpl) => (
          <TemplateRow
            key={tpl.id}
            template={tpl}
            isDefault={tpl.id === state.defaultId}
            isEditing={editingId === tpl.id}
            draftInstructions={draftInstructions}
            draftName={draftName}
            onStartEdit={() => startEdit(tpl)}
            onCancel={cancelEdit}
            onSave={() => void saveEdit(tpl)}
            onReset={() => void resetBuiltin(tpl)}
            onDelete={null}
            onDraftInstructionsChange={setDraftInstructions}
            onDraftNameChange={setDraftName}
          />
        ))}
      </div>

      {customs.length > 0 && (
        <>
          <Separator />
          <div className="flex flex-col gap-2">
            {customs.map((tpl) => (
              <TemplateRow
                key={tpl.id}
                template={tpl}
                isDefault={tpl.id === state.defaultId}
                isEditing={editingId === tpl.id}
                draftInstructions={draftInstructions}
                draftName={draftName}
                onStartEdit={() => startEdit(tpl)}
                onCancel={cancelEdit}
                onSave={() => void saveEdit(tpl)}
                onReset={null}
                onDelete={() => void deleteCustom(tpl)}
                onDraftInstructionsChange={setDraftInstructions}
                onDraftNameChange={setDraftName}
              />
            ))}
          </div>
        </>
      )}

      <Separator />

      {creating ? (
        <div className="flex flex-col gap-2 rounded-md border bg-muted/30 p-3">
          <Label className="text-xs font-medium">
            {t("settings.templates.name")}
          </Label>
          <Input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder={t("settings.templates.name.placeholder")}
          />
          <Label className="mt-2 text-xs font-medium">
            {t("settings.templates.instructions")}
          </Label>
          <Textarea
            className="min-h-32"
            value={newInstructions}
            onChange={(e) => setNewInstructions(e.target.value)}
            placeholder={t("settings.templates.instructions.placeholder")}
          />
          <div className="mt-2 flex justify-end gap-2">
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setCreating(false);
                setNewName("");
                setNewInstructions("");
              }}
            >
              {t("settings.templates.cancel")}
            </Button>
            <Button
              size="sm"
              onClick={() => void createTemplate()}
              disabled={!newName.trim() || !newInstructions.trim()}
            >
              {t("settings.templates.create")}
            </Button>
          </div>
        </div>
      ) : (
        <div>
          <Button
            size="sm"
            variant="outline"
            onClick={() => setCreating(true)}
          >
            + {t("settings.templates.new")}
          </Button>
        </div>
      )}
    </SettingCard>
  );
}

function TemplateRow({
  template,
  isDefault,
  isEditing,
  draftInstructions,
  draftName,
  onStartEdit,
  onCancel,
  onSave,
  onReset,
  onDelete,
  onDraftInstructionsChange,
  onDraftNameChange,
}: {
  template: NotesTemplate;
  isDefault: boolean;
  isEditing: boolean;
  draftInstructions: string;
  draftName: string;
  onStartEdit: () => void;
  onCancel: () => void;
  onSave: () => void;
  onReset: (() => void) | null;
  onDelete: (() => void) | null;
  onDraftInstructionsChange: (v: string) => void;
  onDraftNameChange: (v: string) => void;
}) {
  const t = useT();
  return (
    <div className="rounded-md border bg-card/50 p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <div className="flex items-center gap-2">
            <span className="truncate text-sm font-medium">{template.name}</span>
            <span
              className={cn(
                "rounded-full px-1.5 py-px text-[10px] font-medium uppercase tracking-wider",
                template.builtin
                  ? "bg-muted text-muted-foreground"
                  : "bg-primary/10 text-primary",
              )}
            >
              {template.builtin
                ? t("settings.templates.builtin")
                : t("settings.templates.custom")}
            </span>
            {isDefault && (
              <span className="rounded-full bg-emerald-500/15 px-1.5 py-px text-[10px] font-medium uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                {t("settings.templates.default")}
              </span>
            )}
          </div>
          {!isEditing && (
            <p className="line-clamp-2 text-[12px] leading-snug text-muted-foreground">
              {template.instructions}
            </p>
          )}
        </div>
        {!isEditing && (
          <Button size="sm" variant="outline" onClick={onStartEdit}>
            {t("settings.templates.edit")}
          </Button>
        )}
      </div>

      {isEditing && (
        <div className="mt-3 flex flex-col gap-2">
          {!template.builtin && (
            <>
              <Label className="text-xs font-medium">
                {t("settings.templates.name")}
              </Label>
              <Input
                value={draftName}
                onChange={(e) => onDraftNameChange(e.target.value)}
                placeholder={t("settings.templates.name.placeholder")}
              />
            </>
          )}
          <Label className="mt-1 text-xs font-medium">
            {t("settings.templates.instructions")}
          </Label>
          <Textarea
            className="min-h-32"
            value={draftInstructions}
            onChange={(e) => onDraftInstructionsChange(e.target.value)}
          />
          <div className="mt-1 flex flex-wrap justify-end gap-2">
            {onDelete && (
              <Button
                size="sm"
                variant="outline"
                className="mr-auto text-destructive hover:text-destructive"
                onClick={onDelete}
              >
                <Icon icon={TrashBinTrashIcon} className="size-3.5" />
                {t("settings.templates.delete")}
              </Button>
            )}
            {onReset && (
              <Button size="sm" variant="outline" onClick={onReset}>
                {t("settings.templates.reset")}
              </Button>
            )}
            <Button size="sm" variant="outline" onClick={onCancel}>
              {t("settings.templates.cancel")}
            </Button>
            <Button
              size="sm"
              onClick={onSave}
              disabled={!draftInstructions.trim()}
            >
              {t("settings.templates.save")}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Speaker labels (HuggingFace token for pyannote diarization)
// ---------------------------------------------------------------------------

function SpeakersSection() {
  const t = useT();
  const [tokenMasked, setTokenMasked] = useState<string | null>(null);
  const [tokenInput, setTokenInput] = useState("");
  const [saving, setSaving] = useState(false);

  async function refresh() {
    try {
      const masked = await window.scribe.settings.getHfTokenMasked();
      setTokenMasked(masked);
    } catch {
      setTokenMasked(null);
    }
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
  }, []);

  async function onSave() {
    const t = tokenInput.trim();
    if (!t) return;
    setSaving(true);
    try {
      await window.scribe.settings.setHfToken(t);
      setTokenInput("");
      await refresh();
    } finally {
      setSaving(false);
    }
  }

  async function onClear() {
    await window.scribe.settings.clearHfToken();
    await refresh();
  }

  return (
    <SettingCard
      title={t("settings.hf.title")}
      description={
        <>
          {t("settings.hf.descPrefix")}{" "}
          <a
            href="https://huggingface.co/pyannote/speaker-diarization-3.1"
            target="_blank"
            rel="noreferrer"
            className="text-primary underline hover:no-underline"
          >
            pyannote/speaker-diarization-3.1
          </a>{" "}
          {t("settings.hf.descSuffix")}
        </>
      }
    >
      {tokenMasked ? (
        <div className="flex items-center justify-between rounded-md border bg-muted/30 px-3 py-2 text-sm">
          <div className="flex items-center gap-2">
            <Icon
              icon={CheckCircleIcon}
              className="size-3.5 text-emerald-500"
            />
            <span className="font-mono">{tokenMasked}</span>
          </div>
          <Button size="sm" variant="ghost" onClick={onClear}>
            {t("common.clear")}
          </Button>
        </div>
      ) : (
        <div className="flex gap-2">
          <Input
            type="password"
            placeholder={t("settings.hf.placeholder")}
            value={tokenInput}
            onChange={(e) => setTokenInput(e.target.value)}
            className="font-mono text-xs"
          />
          <Button
            size="sm"
            onClick={onSave}
            disabled={!tokenInput.trim() || saving}
          >
            {saving ? t("common.saving") : t("common.save")}
          </Button>
        </div>
      )}
      <a
        href="https://huggingface.co/settings/tokens"
        target="_blank"
        rel="noreferrer"
        className="self-start text-xs text-muted-foreground underline hover:text-foreground"
      >
        {t("settings.hf.getToken")}
      </a>
    </SettingCard>
  );
}

// ---------------------------------------------------------------------------
// Voice library
// ---------------------------------------------------------------------------

function VoiceLibrarySection() {
  const t = useT();
  const [entries, setEntries] = useState<VoiceLibraryRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    try {
      setError(null);
      const rows = await window.scribe.voice.listLibrary();
      setEntries(rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
  }, []);

  return (
    <SettingCard
      title={t("settings.voice.title")}
      description={t("settings.voice.desc")}
    >
      {error && (
        <div className="rounded-md border border-destructive/40 bg-destructive/10 p-2 text-xs text-destructive">
          {error}
        </div>
      )}
      {entries === null && !error && (
        <div className="text-xs text-muted-foreground">
          {t("common.loading")}
        </div>
      )}
      {entries && entries.length === 0 && (
        <div className="rounded-md border border-dashed bg-muted/30 px-4 py-8 text-center text-sm text-muted-foreground">
          {t("settings.voice.empty")}
        </div>
      )}
      {entries && entries.length > 0 && (
        <div className="flex flex-col rounded-md border">
          {entries.map((e, i) => (
            <VoiceLibraryRowItem
              key={e.id}
              entry={e}
              isLast={i === entries.length - 1}
              onChanged={refresh}
            />
          ))}
        </div>
      )}
    </SettingCard>
  );
}

function VoiceLibraryRowItem({
  entry,
  isLast,
  onChanged,
}: {
  entry: VoiceLibraryRow;
  isLast: boolean;
  onChanged: () => void;
}) {
  const t = useT();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(entry.display_name);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  async function commitRename() {
    const next = draft.trim();
    if (!next || next === entry.display_name) {
      setDraft(entry.display_name);
      setEditing(false);
      return;
    }
    setBusy(true);
    try {
      await window.scribe.voice.renameLibraryEntry(entry.id, next);
      onChanged();
    } finally {
      setBusy(false);
      setEditing(false);
    }
  }

  async function deleteEntry() {
    setBusy(true);
    try {
      await window.scribe.voice.deleteLibraryEntry(entry.id);
      onChanged();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className={cn(
        "flex items-center gap-2 px-3 py-2",
        !isLast && "border-b",
      )}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        {editing ? (
          <Input
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commitRename}
            onKeyDown={(e) => {
              if (e.key === "Enter") void commitRename();
              if (e.key === "Escape") {
                setDraft(entry.display_name);
                setEditing(false);
              }
            }}
            disabled={busy}
            className="h-7 text-sm"
          />
        ) : (
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="self-start truncate text-sm font-medium hover:underline"
            title={t("settings.voice.clickToRename")}
          >
            {entry.display_name}
          </button>
        )}
        <span className="font-mono text-[10px] text-muted-foreground">
          {entry.n_meetings === 1
            ? t("settings.voice.meetingOne", { count: entry.n_meetings })
            : t("settings.voice.meetingMany", { count: entry.n_meetings })}{" "}
          · {entry.dim}-dim
        </span>
      </div>
      <SampleClipPlayer filePath={entry.sample_clip_path} />
      <Button
        size="icon-xs"
        variant="ghost"
        onClick={() => setConfirmDelete(true)}
        disabled={busy}
        title={t("settings.voice.deleteEntry")}
        aria-label={t("settings.voice.deleteEntry")}
      >
        <Icon icon={TrashBinTrashIcon} />
      </Button>
      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={t("settings.voice.deleteTitle")}
        description={t("settings.voice.deleteDesc")}
        confirmLabel={t("common.delete")}
        destructive
        onConfirm={() => void deleteEntry()}
      />
    </div>
  );
}

function SampleClipPlayer({ filePath }: { filePath: string | null }) {
  const { url, loading, error } = useSampleClipUrl(filePath);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    const onEnded = () => setPlaying(false);
    const onPause = () => setPlaying(false);
    const onPlay = () => setPlaying(true);
    el.addEventListener("ended", onEnded);
    el.addEventListener("pause", onPause);
    el.addEventListener("play", onPlay);
    return () => {
      el.removeEventListener("ended", onEnded);
      el.removeEventListener("pause", onPause);
      el.removeEventListener("play", onPlay);
    };
  }, [url]);

  function toggle() {
    const el = audioRef.current;
    if (!el) return;
    if (playing) el.pause();
    else void el.play();
  }

  if (!filePath || error) {
    return (
      <span
        className="text-[10px] text-muted-foreground"
        title={error ?? undefined}
      >
        <Icon icon={Cancel01Icon} className="size-3" />
      </span>
    );
  }

  return (
    <>
      <Button
        size="icon-xs"
        variant="ghost"
        onClick={toggle}
        disabled={loading || !url}
      >
        <Icon icon={playing ? PauseIcon : PlayIcon} />
      </Button>
      {url && <audio ref={audioRef} src={url} preload="auto" />}
    </>
  );
}

// ---------------------------------------------------------------------------
// Calendar
// ---------------------------------------------------------------------------

interface MaskedCreds {
  clientIdMasked: string;
  hasSecret: boolean;
}

function CalendarSection() {
  const t = useT();
  const accounts = useScribe((s) => s.calendarAccounts);
  const loadAccounts = useScribe((s) => s.loadCalendarAccounts);
  const connect = useScribe((s) => s.connectGoogleCalendar);
  const disconnect = useScribe((s) => s.disconnectCalendar);
  const syncCalendar = useScribe((s) => s.syncCalendar);

  const [hasCreds, setHasCreds] = useState<boolean | null>(null);
  const [masked, setMasked] = useState<MaskedCreds | null>(null);
  const [showSetup, setShowSetup] = useState(false);
  const [clientIdInput, setClientIdInput] = useState("");
  const [clientSecretInput, setClientSecretInput] = useState("");
  const [savingCreds, setSavingCreds] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [syncingId, setSyncingId] = useState<string | null>(null);

  // Sync window: a generous range centered on now. Calendar view uses tighter
  // ranges for fast paint, but a manual settings-side sync should refresh a
  // wide enough window to be useful regardless of where the user lands next.
  const DAY = 24 * 60 * 60 * 1000;
  async function onSync(accountId: string) {
    setSyncingId(accountId);
    try {
      const now = Date.now();
      await syncCalendar(accountId, now - 30 * DAY, now + 90 * DAY);
    } finally {
      setSyncingId(null);
    }
  }

  async function refreshCreds() {
    try {
      const [present, m] = await Promise.all([
        window.scribe.calendar.hasCredentials(),
        window.scribe.calendar.getCredentialsMasked(),
      ]);
      setHasCreds(present);
      setMasked(m);
      if (present) setShowSetup(false);
    } catch {
      setHasCreds(false);
      setMasked(null);
    }
  }

  useEffect(() => {
    void loadAccounts();
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refreshCreds();
  }, [loadAccounts]);

  async function onSaveCreds() {
    if (!clientIdInput.trim() || !clientSecretInput.trim()) return;
    setSavingCreds(true);
    try {
      await window.scribe.calendar.setCredentials(
        clientIdInput.trim(),
        clientSecretInput.trim(),
      );
      setClientIdInput("");
      setClientSecretInput("");
      await refreshCreds();
    } finally {
      setSavingCreds(false);
    }
  }

  async function onClearCreds() {
    await window.scribe.calendar.clearCredentials();
    await refreshCreds();
  }

  async function onConnect() {
    setConnecting(true);
    try {
      await connect();
    } finally {
      setConnecting(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <SettingCard
        title={t("settings.cal.creds.title")}
        description={t("settings.cal.creds.desc")}
      >
        {hasCreds === null && (
          <div className="text-xs text-muted-foreground">
            {t("settings.cal.creds.checking")}
          </div>
        )}

        {hasCreds === false && !showSetup && (
          <div className="flex items-center justify-between gap-3 rounded-md border bg-muted/30 px-3 py-3">
            <div className="flex items-center gap-2 text-sm">
              <Icon
                icon={QuestionCircleIcon}
                className="size-4 text-muted-foreground"
              />
              <span>{t("settings.cal.creds.notConfigured")}</span>
            </div>
            <Button size="sm" onClick={() => setShowSetup(true)}>
              {t("settings.cal.creds.showMe")}
            </Button>
          </div>
        )}

        {showSetup && hasCreds === false && (
          <CalendarSetupWizard
            clientIdInput={clientIdInput}
            clientSecretInput={clientSecretInput}
            onChangeClientId={setClientIdInput}
            onChangeClientSecret={setClientSecretInput}
            saving={savingCreds}
            onSave={onSaveCreds}
            onCancel={() => setShowSetup(false)}
          />
        )}

        {hasCreds && masked && (
          <div className="flex items-center gap-2 rounded-md border bg-muted/20 px-3 py-2 text-[12px]">
            <Icon
              icon={CheckCircleIcon}
              className="size-3.5 text-emerald-500"
            />
            <span className="flex-1 truncate font-mono text-muted-foreground">
              {masked.clientIdMasked}
            </span>
            <button
              type="button"
              onClick={onClearCreds}
              className="text-muted-foreground hover:text-destructive"
              title={t("settings.cal.creds.clear")}
            >
              <Icon icon={Cancel01Icon} className="size-3" />
            </button>
          </div>
        )}
      </SettingCard>

      <SettingCard
        title={t("settings.cal.accounts.title")}
        description={t("settings.cal.accounts.desc")}
      >
        {!hasCreds && (
          <div className="rounded-md border border-dashed bg-muted/20 px-4 py-6 text-center text-sm text-muted-foreground">
            {t("settings.cal.accounts.needCreds")}
          </div>
        )}

        {hasCreds && accounts.length === 0 && (
          <Button
            onClick={onConnect}
            disabled={connecting}
            className="self-start gap-1.5"
          >
            <Icon icon={CalendarIcon} className="size-3.5" />
            {connecting
              ? t("settings.cal.accounts.waiting")
              : t("settings.cal.accounts.connect")}
          </Button>
        )}

        {hasCreds && accounts.length > 0 && (
          <div className="flex flex-col gap-1.5">
            {accounts.map((a) => (
              <CalendarAccountRow
                key={a.id}
                account={a}
                syncing={syncingId === a.id}
                onSync={() => void onSync(a.id)}
                onDisconnect={() => disconnect(a.id)}
              />
            ))}
            <Button
              size="sm"
              variant="outline"
              onClick={onConnect}
              disabled={connecting}
              className="mt-2 self-start gap-1.5"
            >
              <Icon icon={CalendarIcon} className="size-3.5" />
              {connecting
                ? t("settings.cal.accounts.waiting")
                : t("settings.cal.accounts.addAnother")}
            </Button>
          </div>
        )}
      </SettingCard>

      <DebugNotificationCard />
    </div>
  );
}

function DebugNotificationCard() {
  const [title, setTitle] = useState("Debug — fake meeting");
  const [hangoutLink, setHangoutLink] = useState("https://meet.google.com/abc-defg-hij");
  const [minutes, setMinutes] = useState("2");
  const [busy, setBusy] = useState(false);
  // Local-only countdown so the user can see the scheduled trigger is live.
  const [firesAtMs, setFiresAtMs] = useState<number | null>(null);
  const [now, setNow] = useState<number>(Date.now());

  useEffect(() => {
    if (firesAtMs == null) return;
    const id = window.setInterval(() => {
      const t = Date.now();
      setNow(t);
      if (t >= firesAtMs) {
        setFiresAtMs(null);
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [firesAtMs]);

  async function trigger(delaySeconds: number) {
    setBusy(true);
    try {
      const opts = {
        title: title.trim() || undefined,
        hangoutLink: hangoutLink.trim() || undefined,
        minutesUntilStart: Math.max(1, Number(minutes) || 2),
        delaySeconds,
      };
      await window.scribe.floating.debugShowNotification(opts);
      if (delaySeconds > 0) {
        setFiresAtMs(Date.now() + delaySeconds * 1000);
      }
    } finally {
      setBusy(false);
    }
  }

  const remainingSec =
    firesAtMs != null ? Math.max(0, Math.ceil((firesAtMs - now) / 1000)) : 0;

  return (
    <SettingCard
      title="Debug"
      description="Trigger a synthetic meeting notification to preview the floating widget."
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1">
          <Label htmlFor="debug-notif-title" className="text-xs">
            Title
          </Label>
          <Input
            id="debug-notif-title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1">
          <Label htmlFor="debug-notif-minutes" className="text-xs">
            Minutes until start
          </Label>
          <Input
            id="debug-notif-minutes"
            type="number"
            min={1}
            value={minutes}
            onChange={(e) => setMinutes(e.target.value)}
          />
        </div>
        <div className="flex flex-col gap-1 sm:col-span-2">
          <Label htmlFor="debug-notif-link" className="text-xs">
            Hangout/Meet link (optional)
          </Label>
          <Input
            id="debug-notif-link"
            value={hangoutLink}
            onChange={(e) => setHangoutLink(e.target.value)}
            placeholder="https://meet.google.com/…"
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          onClick={() => trigger(0)}
          disabled={busy}
          className="gap-1.5"
        >
          <Icon icon={BugIcon} className="size-3.5" />
          Show now
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => trigger(300)}
          disabled={busy}
          className="gap-1.5"
        >
          <Icon icon={BugIcon} className="size-3.5" />
          Show in 5 min
        </Button>
        {firesAtMs != null && (
          <span className="text-xs text-muted-foreground">
            Firing in{" "}
            <span className="font-mono tabular-nums">
              {formatRemaining(remainingSec)}
            </span>{" "}
            — switch to another app to test.
          </span>
        )}
      </div>
    </SettingCard>
  );
}

function formatRemaining(totalSec: number): string {
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function CalendarAccountRow({
  account,
  syncing,
  onSync,
  onDisconnect,
}: {
  account: CalendarAccountPublic;
  syncing: boolean;
  onSync: () => void;
  onDisconnect: () => void;
}) {
  const t = useT();
  const language = useScribe((s) => s.displayLanguage);
  const connectedLabel = useMemo(
    () =>
      new Date(account.connected_at_ms).toLocaleDateString(language, {
        month: "short",
        day: "numeric",
        year: "numeric",
      }),
    [account.connected_at_ms, language],
  );
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);

  return (
    <div className="flex items-center gap-2 rounded-md border bg-muted/20 px-3 py-2 text-[13px]">
      <Icon
        icon={CheckCircleIcon}
        className="size-3.5 shrink-0 text-emerald-500"
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-medium">{account.email}</span>
        <span className="font-mono text-[10px] text-muted-foreground">
          {t("settings.cal.accounts.connectedOn", { date: connectedLabel })}
        </span>
      </div>
      <button
        type="button"
        onClick={onSync}
        disabled={syncing}
        title={t("settings.cal.accounts.syncNow")}
        aria-label={t("settings.cal.accounts.syncNow")}
        className="inline-flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground disabled:opacity-50"
      >
        <Icon
          icon={RefreshIcon}
          className={cn("size-3.5", syncing && "animate-spin")}
        />
      </button>
      <button
        type="button"
        onClick={() => setConfirmDisconnect(true)}
        title={t("settings.cal.accounts.disconnect")}
        aria-label={t("settings.cal.accounts.disconnect")}
        className="inline-flex size-6 items-center justify-center rounded text-muted-foreground hover:bg-destructive/15 hover:text-destructive"
      >
        <Icon icon={Cancel01Icon} className="size-3.5" />
      </button>
      <ConfirmDialog
        open={confirmDisconnect}
        onOpenChange={setConfirmDisconnect}
        title={t("settings.cal.accounts.disconnectTitle")}
        description={t("settings.cal.accounts.disconnectDesc")}
        confirmLabel={t("common.disconnect")}
        destructive
        onConfirm={onDisconnect}
      />
    </div>
  );
}

function CalendarSetupWizard(props: {
  clientIdInput: string;
  clientSecretInput: string;
  onChangeClientId: (v: string) => void;
  onChangeClientSecret: (v: string) => void;
  saving: boolean;
  onSave: () => void;
  onCancel: () => void;
}) {
  const t = useT();
  // The step bodies reference Google Cloud Console screen labels, which are
  // localized by Google according to the user's Google account. Keeping them
  // in English keeps a stable, scannable reference.
  const steps: Array<{ title: string; body: ReactNode }> = [
    {
      title: "Open Google Cloud Console",
      body: (
        <>
          Go to{" "}
          <ExternalLink href="https://console.cloud.google.com/projectcreate">
            console.cloud.google.com/projectcreate
          </ExternalLink>{" "}
          and create a new project (e.g. <Mono>Scribe</Mono>).
        </>
      ),
    },
    {
      title: "Enable the Google Calendar, Meet + Docs APIs",
      body: (
        <>
          Open{" "}
          <ExternalLink href="https://console.cloud.google.com/apis/library/calendar-json.googleapis.com">
            APIs & Services → Library → Google Calendar API
          </ExternalLink>{" "}
          and click <Mono>Enable</Mono>. Do the same for the{" "}
          <ExternalLink href="https://console.cloud.google.com/apis/library/meet.googleapis.com">
            Google Meet API
          </ExternalLink>{" "}
          and the{" "}
          <ExternalLink href="https://console.cloud.google.com/apis/library/docs.googleapis.com">
            Google Docs API
          </ExternalLink>{" "}
          (both needed to import Meet transcripts — Docs is the fallback for
          meetings you were invited to but didn&apos;t attend).
        </>
      ),
    },
    {
      title: "Configure the OAuth consent screen",
      body: (
        <>
          In{" "}
          <ExternalLink href="https://console.cloud.google.com/apis/credentials/consent">
            APIs & Services → OAuth consent screen
          </ExternalLink>
          : pick <Mono>External</Mono>, add your email, add the scopes{" "}
          <Mono>calendar.readonly</Mono>, <Mono>meetings.space.readonly</Mono>,{" "}
          <Mono>documents.readonly</Mono>, <Mono>userinfo.email</Mono>,{" "}
          <Mono>openid</Mono>. Add yourself as a Test user.
        </>
      ),
    },
    {
      title: "Create the OAuth credentials",
      body: (
        <>
          In{" "}
          <ExternalLink href="https://console.cloud.google.com/apis/credentials">
            APIs & Services → Credentials
          </ExternalLink>{" "}
          click <Mono>+ Create credentials → OAuth client ID</Mono>, pick{" "}
          <Mono>Desktop app</Mono>. Copy the <Mono>Client ID</Mono> and{" "}
          <Mono>Client secret</Mono> shown in the popup.
        </>
      ),
    },
    {
      title: "Paste them below",
      body: <>Stored encrypted on this Mac (macOS Keychain).</>,
    },
  ];

  return (
    <div className="flex flex-col gap-4 rounded-md border bg-muted/30 p-4">
      <div className="flex items-center justify-between">
        <h4 className="text-sm font-semibold">
          {t("settings.cal.wizard.title")}
        </h4>
        <button
          type="button"
          onClick={props.onCancel}
          className="text-[12px] text-muted-foreground hover:text-foreground"
        >
          {t("common.cancel")}
        </button>
      </div>

      <ol className="flex flex-col gap-3 text-[13px] text-muted-foreground">
        {steps.map((s, i) => (
          <li key={i} className="flex gap-3 leading-snug">
            <span className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-foreground/85 text-[11px] font-bold text-background">
              {i + 1}
            </span>
            <div className="flex-1">
              <div className="font-medium text-foreground">{s.title}</div>
              <div className="mt-0.5">{s.body}</div>
            </div>
          </li>
        ))}
      </ol>

      <Separator />

      <div className="flex flex-col gap-2">
        <Label htmlFor="cal-client-id" className="text-[12px]">
          {t("settings.cal.wizard.clientId")}
        </Label>
        <Input
          id="cal-client-id"
          value={props.clientIdInput}
          onChange={(e) => props.onChangeClientId(e.target.value)}
          placeholder="xxxxxx.apps.googleusercontent.com"
          className="font-mono text-xs"
        />
        <Label htmlFor="cal-client-secret" className="mt-2 text-[12px]">
          {t("settings.cal.wizard.clientSecret")}
        </Label>
        <Input
          id="cal-client-secret"
          value={props.clientSecretInput}
          onChange={(e) => props.onChangeClientSecret(e.target.value)}
          placeholder="GOCSPX-..."
          type="password"
          className="font-mono text-xs"
        />
        <div className="mt-3">
          <Button
            onClick={props.onSave}
            disabled={
              !props.clientIdInput.trim() ||
              !props.clientSecretInput.trim() ||
              props.saving
            }
          >
            {props.saving
              ? t("common.saving")
              : t("settings.cal.wizard.save")}
          </Button>
        </div>
      </div>
    </div>
  );
}

function ExternalLink({
  href,
  children,
}: {
  href: string;
  children: ReactNode;
}) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="text-primary underline hover:no-underline"
    >
      {children}
    </a>
  );
}

function Mono({ children }: { children: ReactNode }) {
  return (
    <code className="rounded bg-muted px-1 py-px font-mono text-[11px] text-foreground">
      {children}
    </code>
  );
}

// ---------------------------------------------------------------------------
// Claude integration (MCP server)
// ---------------------------------------------------------------------------

interface McpServerInfo {
  scriptPath: string | null;
  claudeDesktopConfigPath: string;
  configSnippet: string;
  requiresNode: boolean;
  allowWrites: boolean;
}

type SkillStatus = "not-installed" | "installed" | "outdated" | "missing";

interface SkillInfo {
  status: SkillStatus;
  bundledPath: string | null;
  installedPath: string;
  bundledSize: number | null;
  installedMtimeMs: number | null;
  hasUserSection: boolean;
}

function ClaudeMcpSection() {
  const t = useT();
  const [info, setInfo] = useState<McpServerInfo | null>(null);
  const [skill, setSkill] = useState<SkillInfo | null>(null);
  const [copied, setCopied] = useState(false);
  const [skillBusy, setSkillBusy] = useState(false);
  const [skillError, setSkillError] = useState<string | null>(null);
  const [skillNote, setSkillNote] = useState<string | null>(null);

  async function refresh() {
    const [nextInfo, nextSkill] = await Promise.all([
      window.scribe.mcp.getServerInfo(),
      window.scribe.mcp.getSkillInfo(),
    ]);
    setInfo(nextInfo);
    setSkill(nextSkill);
  }

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
  }, []);

  async function copySnippet() {
    if (!info?.configSnippet) return;
    try {
      await navigator.clipboard.writeText(info.configSnippet);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      /* clipboard unavailable — user can select text manually */
    }
  }

  async function revealClaudeConfig() {
    await window.scribe.mcp.revealClaudeConfig();
  }

  async function toggleAllowWrites(next: boolean) {
    await window.scribe.mcp.setAllowWrites(next);
    await refresh();
  }

  async function installSkill() {
    setSkillBusy(true);
    setSkillError(null);
    setSkillNote(null);
    try {
      const res = await window.scribe.mcp.installSkill();
      if (!res.ok) {
        setSkillError(res.error ?? "install failed");
      } else if (res.backupPath) {
        setSkillNote(`${t("settings.mcp.skill.backedUp")} ${res.backupPath}`);
      } else if (res.preservedUserSection) {
        setSkillNote(t("settings.mcp.skill.preserved"));
      }
      await refresh();
    } finally {
      setSkillBusy(false);
    }
  }

  async function uninstallSkill() {
    setSkillBusy(true);
    setSkillError(null);
    setSkillNote(null);
    try {
      const res = await window.scribe.mcp.uninstallSkill();
      if (!res.ok) setSkillError(res.error ?? "uninstall failed");
      await refresh();
    } finally {
      setSkillBusy(false);
    }
  }

  async function revealSkill() {
    await window.scribe.mcp.revealInstalledSkill();
  }

  if (!info) {
    return (
      <SettingCard
        title={t("settings.mcp.title")}
        description={t("settings.mcp.desc")}
      >
        <Skeleton className="h-32 w-full" />
      </SettingCard>
    );
  }

  const isBuilt = info.scriptPath !== null;

  return (
    <div className="flex flex-col gap-6">
      <SettingCard
        title={t("settings.mcp.title")}
        description={t("settings.mcp.desc")}
      >
        <FieldRow
          label={t("settings.mcp.status")}
          description={t("settings.mcp.status.desc")}
        >
          <div className="flex items-center gap-2">
            {isBuilt ? (
              <span className="inline-flex items-center gap-1 text-xs text-emerald-600 dark:text-emerald-400">
                <Icon
                  icon={CheckCircleIcon}
                  className="size-3.5"
                />
                {t("settings.mcp.status.ready")}
              </span>
            ) : (
              <span className="text-xs text-amber-600 dark:text-amber-400">
                {t("settings.mcp.status.notBuilt")}
              </span>
            )}
            <Button
              size="sm"
              variant="outline"
              onClick={() => void refresh()}
              title={t("settings.mcp.recheck")}
            >
              <Icon icon={RefreshIcon} className="size-3.5" />
              {t("settings.mcp.recheck")}
            </Button>
          </div>
        </FieldRow>

        {isBuilt && (
          <>
            <Separator />
            <FieldRow
              label={t("settings.mcp.scriptPath")}
              description={t("settings.mcp.scriptPath.desc")}
            >
              <code className="block max-w-md break-all rounded bg-muted px-2 py-1 font-mono text-[11px] text-muted-foreground">
                {info.scriptPath}
              </code>
            </FieldRow>

            <Separator />

            <FieldRow
              label={t("settings.mcp.snippet")}
              description={t("settings.mcp.snippet.desc")}
            >
              <Button
                size="sm"
                variant="outline"
                onClick={() => void copySnippet()}
              >
                {copied
                  ? t("settings.mcp.snippet.copied")
                  : t("settings.mcp.snippet.copy")}
              </Button>
            </FieldRow>
            <Textarea
              readOnly
              value={info.configSnippet}
              spellCheck={false}
              className="font-mono text-[11px]"
              rows={8}
            />

            <Separator />

            <FieldRow
              label={t("settings.mcp.claudeConfig")}
              description={t("settings.mcp.claudeConfig.desc")}
            >
              <Button
                size="sm"
                variant="outline"
                onClick={() => void revealClaudeConfig()}
              >
                {t("settings.mcp.claudeConfig.reveal")}
              </Button>
            </FieldRow>
            <code className="block max-w-md break-all rounded bg-muted px-2 py-1 font-mono text-[11px] text-muted-foreground">
              {info.claudeDesktopConfigPath}
            </code>

            <Separator />

            <FieldRow
              label={t("settings.mcp.allowWrites")}
              description={t("settings.mcp.allowWrites.desc")}
            >
              <div className="flex items-center gap-2">
                <Checkbox
                  checked={info.allowWrites}
                  onCheckedChange={(c) =>
                    void toggleAllowWrites(c === true)
                  }
                />
                <span className="text-xs text-muted-foreground">
                  {info.allowWrites
                    ? t("settings.mcp.allowWrites.on")
                    : t("settings.mcp.allowWrites.off")}
                </span>
              </div>
            </FieldRow>
          </>
        )}

        <Separator />

        <p className="text-xs leading-relaxed text-muted-foreground">
          {t("settings.mcp.nodeRequirement")}
        </p>
      </SettingCard>

      <SettingCard
        title={t("settings.mcp.skill.title")}
        description={t("settings.mcp.skill.desc")}
      >
        {!skill ? (
          <Skeleton className="h-20 w-full" />
        ) : (
          <>
            <FieldRow
              label={t("settings.mcp.skill.status")}
              description={t("settings.mcp.skill.status.desc")}
            >
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center gap-2">
                  <SkillStatusBadge status={skill.status} />
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void refresh()}
                    title={t("settings.mcp.recheck")}
                    disabled={skillBusy}
                  >
                    <Icon icon={RefreshIcon} className="size-3.5" />
                    {t("settings.mcp.recheck")}
                  </Button>
                </div>
                {skill.hasUserSection && (
                  <span className="text-[11px] text-muted-foreground">
                    {t("settings.mcp.skill.userSection")}
                  </span>
                )}
              </div>
            </FieldRow>

            <Separator />

            <FieldRow
              label={t("settings.mcp.skill.path")}
              description={t("settings.mcp.skill.path.desc")}
            >
              <code className="block max-w-md break-all rounded bg-muted px-2 py-1 font-mono text-[11px] text-muted-foreground">
                {skill.installedPath}
              </code>
            </FieldRow>

            <Separator />

            <FieldRow
              label={t("settings.mcp.skill.actions")}
              description={t("settings.mcp.skill.actions.desc")}
            >
              <div className="flex flex-wrap items-center gap-2">
                {skill.status === "missing" ? (
                  <span className="text-xs text-amber-600 dark:text-amber-400">
                    {t("settings.mcp.skill.bundledMissing")}
                  </span>
                ) : (
                  <>
                    <Button
                      size="sm"
                      onClick={() => void installSkill()}
                      disabled={skillBusy || skill.status === "installed"}
                    >
                      {skill.status === "not-installed"
                        ? t("settings.mcp.skill.install")
                        : skill.status === "outdated"
                          ? t("settings.mcp.skill.update")
                          : t("settings.mcp.skill.upToDate")}
                    </Button>
                    {skill.status !== "not-installed" && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => void revealSkill()}
                        disabled={skillBusy}
                      >
                        {t("settings.mcp.skill.reveal")}
                      </Button>
                    )}
                    {skill.status !== "not-installed" && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => void uninstallSkill()}
                        disabled={skillBusy}
                      >
                        {t("settings.mcp.skill.uninstall")}
                      </Button>
                    )}
                  </>
                )}
              </div>
            </FieldRow>

            {skillError && (
              <p className="text-xs text-destructive">
                {skillError}
              </p>
            )}
            {skillNote && (
              <p className="text-xs text-muted-foreground">{skillNote}</p>
            )}
          </>
        )}
      </SettingCard>
    </div>
  );
}

function SkillStatusBadge({ status }: { status: SkillStatus }) {
  const t = useT();
  if (status === "installed") {
    return (
      <span className="inline-flex items-center gap-1 text-xs text-emerald-600 dark:text-emerald-400">
        <Icon icon={CheckCircleIcon} className="size-3.5" />
        {t("settings.mcp.skill.status.installed")}
      </span>
    );
  }
  if (status === "outdated") {
    return (
      <span className="text-xs text-amber-600 dark:text-amber-400">
        {t("settings.mcp.skill.status.outdated")}
      </span>
    );
  }
  if (status === "missing") {
    return (
      <span className="text-xs text-amber-600 dark:text-amber-400">
        {t("settings.mcp.skill.status.missing")}
      </span>
    );
  }
  return (
    <span className="text-xs text-muted-foreground">
      {t("settings.mcp.skill.status.notInstalled")}
    </span>
  );
}

// ---------------------------------------------------------------------------
// About
// ---------------------------------------------------------------------------

const IS_DEV = process.env.NODE_ENV === "development";

function AboutSection() {
  const t = useT();
  return (
    <div className="flex flex-col gap-6">
      <SettingCard
        title={t("settings.about.title")}
        description={t("settings.about.desc")}
      >
        <FieldRow
          label={t("settings.about.version")}
          description={t("settings.about.version.desc")}
        >
          <span className="font-mono text-xs tabular-nums text-muted-foreground">
            0.1.0
          </span>
        </FieldRow>
        <Separator />
        <FieldRow
          label={t("settings.about.storage")}
          description={t("settings.about.storage.desc")}
        >
          <span />
        </FieldRow>
        <Separator />
        <FieldRow
          label={t("settings.about.diar")}
          description={t("settings.about.diar.desc")}
        >
          <a
            href="https://huggingface.co/pyannote/speaker-diarization-3.1"
            target="_blank"
            rel="noreferrer"
            className="text-xs text-primary underline hover:no-underline"
          >
            {t("settings.about.diar.link")}
          </a>
        </FieldRow>
        <Separator />
        <FieldRow
          label={t("settings.about.engine")}
          description={t("settings.about.engine.desc")}
        >
          <a
            href="https://github.com/m-bain/whisperX"
            target="_blank"
            rel="noreferrer"
            className="text-xs text-primary underline hover:no-underline"
          >
            {t("settings.about.engine.link")}
          </a>
        </FieldRow>
      </SettingCard>

      {IS_DEV && <DevDebugCard />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Dev-only debug toolkit (only rendered when NODE_ENV=development)
// ---------------------------------------------------------------------------

function DevDebugCard() {
  const selectedId = useScribe((s) => s.selectedId);
  const [log, setLog] = useState<string[]>([]);
  const [mockRunning, setMockRunning] = useState<null | "transcribe" | "generate">(
    null,
  );
  const mockTimerRef = useRef<number | null>(null);

  function pushLog(line: string) {
    setLog((cur) => [...cur, `${new Date().toLocaleTimeString()}  ${line}`].slice(-50));
  }

  // -------- Renderer-only actions --------

  function reloadWindow() {
    window.location.reload();
  }

  function dumpStore() {
    const state = useScribe.getState();
    console.log("[Scribe debug] store snapshot", state);
    pushLog("store snapshot logged to console");
  }

  function emitError(long = false) {
    const msg = long
      ? "Synthetic dev error — this is a long message used to verify how the error toast wraps a multi-line payload, including stack-trace-shaped content like at Object.<anonymous> (foo.ts:42)"
      : "Synthetic dev error";
    useScribe.setState({ error: msg });
    pushLog(`error toast triggered (${long ? "long" : "short"})`);
  }

  function clearStorageAndReload() {
    try {
      window.localStorage.clear();
      window.sessionStorage.clear();
    } catch {
      /* ignore */
    }
    pushLog("renderer storage cleared, reloading…");
    setTimeout(() => window.location.reload(), 150);
  }

  async function pingIpc() {
    const t0 = performance.now();
    try {
      const res = await window.scribe.ping();
      const dt = (performance.now() - t0).toFixed(1);
      pushLog(`ping ok at=${res.at} (${dt}ms)`);
    } catch (err) {
      pushLog(`ping failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  function listIpcSurface() {
    const api = window.scribe as unknown as Record<string, unknown>;
    const methods: string[] = [];
    for (const [ns, val] of Object.entries(api)) {
      if (typeof val === "function") methods.push(ns + "()");
      else if (val && typeof val === "object") {
        for (const fn of Object.keys(val as object)) {
          methods.push(`${ns}.${fn}()`);
        }
      }
    }
    console.log("[Scribe debug] IPC surface", methods);
    pushLog(`IPC surface logged (${methods.length} methods)`);
  }

  // -------- Mock processing animator --------

  function stopMock() {
    if (mockTimerRef.current != null) {
      window.clearInterval(mockTimerRef.current);
      mockTimerRef.current = null;
    }
    useScribe.setState({ processing: { kind: "idle" } });
    setMockRunning(null);
  }

  function startMock(phase: "transcribe" | "generate") {
    if (mockRunning) stopMock();
    const meetingId = selectedId ?? "dev-mock-meeting";
    setMockRunning(phase);
    pushLog(`mock processing started: ${phase} (meeting ${meetingId})`);
    let pct = 0;
    const stages =
      phase === "transcribe"
        ? [
            "starting",
            "mixing",
            "loading-model",
            "transcribing",
            "transcribed",
            "diarizing",
          ]
        : ["starting", "loading-runtime", "drafting", "polishing"];
    const now = Date.now();
    useScribe.setState({
      processing: {
        kind: "processing",
        meetingId,
        flow: phase === "transcribe" ? "transcribe-only" : "generate-only",
        phase,
        stage: stages[0],
        pct: 0,
        model: phase === "transcribe" ? "whisper-large-v3" : "llama-3.1-8b",
        startedAt: now,
        driftAnchorStage: stages[0],
        driftAnchorAt: now,
        driftAnchorPct: 0,
      },
    });
    mockTimerRef.current = window.setInterval(() => {
      pct = Math.min(100, pct + 5 + Math.random() * 7);
      const stage = stages[Math.min(stages.length - 1, Math.floor((pct / 100) * stages.length))];
      useScribe.setState((s) => {
        if (s.processing.kind !== "processing") return s;
        return {
          processing: { ...s.processing, pct: Math.round(pct), stage },
        };
      });
      if (pct >= 100) {
        if (mockTimerRef.current != null) {
          window.clearInterval(mockTimerRef.current);
          mockTimerRef.current = null;
        }
        window.setTimeout(() => {
          useScribe.setState({ processing: { kind: "idle" } });
          setMockRunning(null);
          pushLog("mock processing finished");
        }, 600);
      }
    }, 250);
  }

  function mockActiveCalendarEvent() {
    const now = Date.now();
    useScribe.setState({
      activeCalendarEvent: {
        id: "dev-mock-event",
        account_id: "dev",
        source_event_id: "dev",
        title: "Mock meeting (dev)",
        description: null,
        location: "Dev null",
        start_at_ms: now - 5 * 60 * 1000,
        end_at_ms: now + 25 * 60 * 1000,
        hangout_link: null,
        attendees_json: null,
        meeting_id: null,
        updated_at_ms: now,
      },
    });
    pushLog("activeCalendarEvent set — Start Scribe should now show event subtitle");
  }

  function clearActiveCalendarEvent() {
    useScribe.setState({ activeCalendarEvent: null });
    pushLog("activeCalendarEvent cleared");
  }

  useEffect(() => {
    return () => {
      if (mockTimerRef.current != null) {
        window.clearInterval(mockTimerRef.current);
      }
    };
  }, []);

  return (
    <SettingCard
      title={
        <span className="flex items-center gap-2">
          <Icon
            icon={BugIcon}
            className="size-4 text-amber-500"
          />
          Developer tools
          <span className="rounded-sm bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-amber-600 dark:text-amber-400">
            dev only
          </span>
        </span>
      }
      description="These actions only appear in development builds. They drive the UI directly — no backend mutation."
    >
      <DebugGroup label="Window">
        <DebugBtn onClick={reloadWindow}>Reload window</DebugBtn>
        <DebugBtn onClick={clearStorageAndReload} destructive>
          Clear renderer storage + reload
        </DebugBtn>
      </DebugGroup>

      <DebugGroup label="State inspection">
        <DebugBtn onClick={dumpStore}>Dump store to console</DebugBtn>
        <DebugBtn onClick={listIpcSurface}>Log IPC surface</DebugBtn>
        <DebugBtn onClick={pingIpc}>Ping IPC bridge</DebugBtn>
      </DebugGroup>

      <DebugGroup label="UI mocks">
        <DebugBtn onClick={() => emitError(false)}>Trigger error toast</DebugBtn>
        <DebugBtn onClick={() => emitError(true)}>
          Trigger long error toast
        </DebugBtn>
        <DebugBtn
          onClick={() =>
            mockRunning === "transcribe" ? stopMock() : startMock("transcribe")
          }
          active={mockRunning === "transcribe"}
        >
          {mockRunning === "transcribe"
            ? "Stop mock transcribe"
            : "Mock processing — transcribe"}
        </DebugBtn>
        <DebugBtn
          onClick={() =>
            mockRunning === "generate" ? stopMock() : startMock("generate")
          }
          active={mockRunning === "generate"}
        >
          {mockRunning === "generate"
            ? "Stop mock generate"
            : "Mock processing — generate"}
        </DebugBtn>
        <DebugBtn onClick={mockActiveCalendarEvent}>
          Mock “happening now” event
        </DebugBtn>
        <DebugBtn onClick={clearActiveCalendarEvent}>
          Clear active event
        </DebugBtn>
      </DebugGroup>

      <div>
        <div className="mb-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
          Activity log
        </div>
        <div className="h-32 overflow-y-auto rounded-md border bg-muted/40 p-2 font-mono text-[10.5px] leading-relaxed">
          {log.length === 0 ? (
            <span className="text-muted-foreground">
              Output from debug actions will appear here.
            </span>
          ) : (
            log.map((line, i) => (
              <div key={i} className="truncate text-muted-foreground">
                {line}
              </div>
            ))
          )}
        </div>
      </div>

      <div className="text-[11px] text-muted-foreground">
        Selected meeting:{" "}
        <code className="rounded bg-muted px-1 py-px font-mono">
          {selectedId ?? "—"}
        </code>{" "}
        — mock processing attaches to this meeting so the progress UI lights up
        in place.
      </div>
    </SettingCard>
  );
}

function DebugGroup({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
        {label}
      </div>
      <div className="flex flex-wrap gap-1.5">{children}</div>
    </div>
  );
}

function DebugBtn({
  onClick,
  children,
  destructive,
  active,
}: {
  onClick: () => void;
  children: ReactNode;
  destructive?: boolean;
  active?: boolean;
}) {
  return (
    <Button
      type="button"
      size="xs"
      variant={destructive ? "outline" : active ? "default" : "outline"}
      onClick={onClick}
      className={cn(
        destructive &&
          "border-destructive/40 text-destructive hover:bg-destructive/10 hover:text-destructive",
      )}
    >
      {children}
    </Button>
  );
}

