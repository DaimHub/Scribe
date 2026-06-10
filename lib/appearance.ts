"use client";

import { useEffect, useState } from "react";

import type { TranslationKey } from "@/lib/i18n/dictionaries";

// Appearance personalization beyond accent (lib/accent.ts) and fonts
// (lib/fonts.ts): color palette, font-size scale, density, corner radius,
// interface zoom and user CSS. Same architecture as its siblings — renderer-
// only preferences persisted to localStorage, applied to <html> as data
// attributes / CSS variables, with a pre-paint bootstrap script
// (APPEARANCE_BOOTSTRAP_SCRIPT) so a customised app never flashes defaults.
//
// The matching CSS lives in app/globals.css:
//   - html[data-scribe-palette="…"] blocks re-tint the neutral tokens
//     (background / card / muted / border / sidebar…) for light and dark.
//   - --scribe-font-scale multiplies the Tailwind --text-* sizes.
//   - html[data-scribe-density="…"] overrides --spacing (every padding/gap
//     utility derives from it in Tailwind v4).
//   - --radius feeds every --radius-* token (set inline, here).
//
// Zoom is the one knob that needs Electron: it calls window.scribe.ui
// (webFrame) and is also boot-applied by the preload script. Mini windows
// (/mini/*) are fixed-size pills — they get palettes/accent/fonts but are
// deliberately excluded from zoom, density, font scale and custom CSS.

// ---------------------------------------------------------------------------
// Color palettes
// ---------------------------------------------------------------------------

export type PaletteName =
  | "default"
  | "slate"
  | "sepia"
  | "nord"
  | "forest"
  | "contrast";

export interface PaletteDef {
  name: PaletteName;
  i18nKey: TranslationKey;
  /** Picker swatch backgrounds — the palette's light & dark --background. */
  swatchLight: string;
  swatchDark: string;
}

export const PALETTES: readonly PaletteDef[] = [
  {
    name: "default",
    i18nKey: "settings.appearance.palette.default",
    swatchLight: "oklch(1 0 0)",
    swatchDark: "oklch(0.145 0 0)",
  },
  {
    name: "slate",
    i18nKey: "settings.appearance.palette.slate",
    swatchLight: "oklch(0.972 0.006 255)",
    swatchDark: "oklch(0.178 0.016 262)",
  },
  {
    name: "sepia",
    i18nKey: "settings.appearance.palette.sepia",
    swatchLight: "oklch(0.971 0.013 85)",
    swatchDark: "oklch(0.172 0.012 65)",
  },
  {
    name: "nord",
    i18nKey: "settings.appearance.palette.nord",
    swatchLight: "oklch(0.943 0.011 250)",
    swatchDark: "oklch(0.322 0.022 268)",
  },
  {
    name: "forest",
    i18nKey: "settings.appearance.palette.forest",
    swatchLight: "oklch(0.973 0.009 152)",
    swatchDark: "oklch(0.177 0.018 158)",
  },
  {
    name: "contrast",
    i18nKey: "settings.appearance.palette.contrast",
    swatchLight: "oklch(1 0 0)",
    swatchDark: "oklch(0.09 0 0)",
  },
];

export const DEFAULT_PALETTE: PaletteName = "default";
export const PALETTE_STORAGE_KEY = "scribe:palette";
const PALETTE_ATTR = "data-scribe-palette";

export function isPaletteName(value: unknown): value is PaletteName {
  return typeof value === "string" && PALETTES.some((p) => p.name === value);
}

export function applyPalette(name: PaletteName): void {
  if (typeof document === "undefined") return;
  if (name === "default") {
    document.documentElement.removeAttribute(PALETTE_ATTR);
  } else {
    document.documentElement.setAttribute(PALETTE_ATTR, name);
  }
}

export function loadPalette(): PaletteName {
  const raw = readLs(PALETTE_STORAGE_KEY);
  return isPaletteName(raw) ? raw : DEFAULT_PALETTE;
}

// ---------------------------------------------------------------------------
// Font-size scale
// ---------------------------------------------------------------------------

export const FONT_SCALE_STORAGE_KEY = "scribe:fontScale";
export const DEFAULT_FONT_SCALE = 1;
export const MIN_FONT_SCALE = 0.85;
export const MAX_FONT_SCALE = 1.2;
export const FONT_SCALE_STEP = 0.05;
const FONT_SCALE_VAR = "--scribe-font-scale";

function clampFontScale(value: number): number {
  return Math.min(MAX_FONT_SCALE, Math.max(MIN_FONT_SCALE, value));
}

export function applyFontScale(scale: number): void {
  if (typeof document === "undefined") return;
  const s = clampFontScale(scale);
  if (s === DEFAULT_FONT_SCALE) {
    document.documentElement.style.removeProperty(FONT_SCALE_VAR);
  } else {
    document.documentElement.style.setProperty(FONT_SCALE_VAR, String(s));
  }
}

export function loadFontScale(): number {
  const raw = readLs(FONT_SCALE_STORAGE_KEY);
  const n = raw === null ? NaN : Number.parseFloat(raw);
  return Number.isFinite(n) ? clampFontScale(n) : DEFAULT_FONT_SCALE;
}

// ---------------------------------------------------------------------------
// Density — scales Tailwind's --spacing unit, i.e. every padding/margin/gap.
// ---------------------------------------------------------------------------

export type Density = "compact" | "default" | "comfortable";

export const DENSITIES: readonly Density[] = [
  "compact",
  "default",
  "comfortable",
];
export const DEFAULT_DENSITY: Density = "default";
export const DENSITY_STORAGE_KEY = "scribe:density";
const DENSITY_ATTR = "data-scribe-density";

export function isDensity(value: unknown): value is Density {
  return value === "compact" || value === "default" || value === "comfortable";
}

export function applyDensity(density: Density): void {
  if (typeof document === "undefined") return;
  if (density === "default") {
    document.documentElement.removeAttribute(DENSITY_ATTR);
  } else {
    document.documentElement.setAttribute(DENSITY_ATTR, density);
  }
}

export function loadDensity(): Density {
  const raw = readLs(DENSITY_STORAGE_KEY);
  return isDensity(raw) ? raw : DEFAULT_DENSITY;
}

// ---------------------------------------------------------------------------
// Corner radius — one variable, every --radius-* token derives from it.
// ---------------------------------------------------------------------------

export type RadiusChoice = "none" | "small" | "default" | "large" | "xl";

export interface RadiusDef {
  key: RadiusChoice;
  i18nKey: TranslationKey;
  /** Value for the --radius variable; null = keep the stylesheet default. */
  rem: number | null;
}

export const RADII: readonly RadiusDef[] = [
  { key: "none", i18nKey: "settings.appearance.radius.none", rem: 0 },
  { key: "small", i18nKey: "settings.appearance.radius.small", rem: 0.4 },
  { key: "default", i18nKey: "settings.appearance.radius.default", rem: null },
  { key: "large", i18nKey: "settings.appearance.radius.large", rem: 0.9 },
  { key: "xl", i18nKey: "settings.appearance.radius.xl", rem: 1.2 },
];

export const DEFAULT_RADIUS: RadiusChoice = "default";
/** The stylesheet's --radius (globals.css) — used for picker previews only. */
export const STYLESHEET_RADIUS_REM = 0.625;
export const RADIUS_STORAGE_KEY = "scribe:radius";
const RADIUS_VAR = "--radius";

export function isRadiusChoice(value: unknown): value is RadiusChoice {
  return typeof value === "string" && RADII.some((r) => r.key === value);
}

export function applyRadius(choice: RadiusChoice): void {
  if (typeof document === "undefined") return;
  const def = RADII.find((r) => r.key === choice);
  if (!def || def.rem === null) {
    document.documentElement.style.removeProperty(RADIUS_VAR);
  } else {
    document.documentElement.style.setProperty(RADIUS_VAR, `${def.rem}rem`);
  }
}

export function loadRadius(): RadiusChoice {
  const raw = readLs(RADIUS_STORAGE_KEY);
  return isRadiusChoice(raw) ? raw : DEFAULT_RADIUS;
}

// ---------------------------------------------------------------------------
// Interface zoom — Electron webFrame via window.scribe.ui. The preload script
// boot-applies the persisted factor before the page renders; the hook below
// only handles user changes + the defensive re-apply in AppearanceSync.
// ---------------------------------------------------------------------------

export const ZOOM_STORAGE_KEY = "scribe:zoomFactor";
export const DEFAULT_ZOOM = 1;
export const MIN_ZOOM = 0.8;
export const MAX_ZOOM = 1.5;
export const ZOOM_STEP = 0.1;

export function clampZoom(value: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value));
}

export function applyZoom(factor: number): void {
  if (typeof window === "undefined") return;
  // Absent outside Electron (plain-browser `next dev`) — silently skip.
  window.scribe?.ui?.setZoomFactor(clampZoom(factor));
}

export function loadZoom(): number {
  const raw = readLs(ZOOM_STORAGE_KEY);
  const n = raw === null ? NaN : Number.parseFloat(raw);
  return Number.isFinite(n) ? clampZoom(n) : DEFAULT_ZOOM;
}

// ---------------------------------------------------------------------------
// Custom CSS — Obsidian-style escape hatch, injected as a <style> tag.
// ---------------------------------------------------------------------------

export const CUSTOM_CSS_STORAGE_KEY = "scribe:customCss";
const CUSTOM_CSS_STYLE_ID = "scribe-custom-css";

export function applyCustomCss(css: string): void {
  if (typeof document === "undefined") return;
  let tag = document.getElementById(CUSTOM_CSS_STYLE_ID);
  if (!css.trim()) {
    tag?.remove();
    return;
  }
  if (!tag) {
    tag = document.createElement("style");
    tag.id = CUSTOM_CSS_STYLE_ID;
  }
  tag.textContent = css;
  // appendChild moves an already-attached node: keeps the user CSS last in
  // <head>, after the app stylesheets, so it wins cascade ties.
  document.head.appendChild(tag);
}

export function loadCustomCss(): string {
  return readLs(CUSTOM_CSS_STORAGE_KEY) ?? "";
}

// ---------------------------------------------------------------------------
// localStorage helpers (same contract as lib/fonts.ts)
// ---------------------------------------------------------------------------

function readLs(key: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeLs(key: string, value: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, value);
  } catch {
    /* ignore */
  }
}

// ---------------------------------------------------------------------------
// Pre-paint bootstrap. Zoom is handled by the preload (needs webFrame);
// everything else is plain DOM and belongs here. Mini windows only take the
// palette — the pills are fixed-size and must not reflow.
// ---------------------------------------------------------------------------

export const APPEARANCE_BOOTSTRAP_SCRIPT = `
(function(){
  try {
    var d = document.documentElement;
    var palettes = ${JSON.stringify(
      Object.fromEntries(
        PALETTES.filter((p) => p.name !== "default").map((p) => [p.name, 1]),
      ),
    )};
    var palette = localStorage.getItem(${JSON.stringify(PALETTE_STORAGE_KEY)});
    if (palette && palettes[palette]) d.setAttribute(${JSON.stringify(
      PALETTE_ATTR,
    )}, palette);
    if (location.pathname.indexOf("/mini/") !== -1) return;
    var density = localStorage.getItem(${JSON.stringify(DENSITY_STORAGE_KEY)});
    if (density === "compact" || density === "comfortable")
      d.setAttribute(${JSON.stringify(DENSITY_ATTR)}, density);
    var radii = ${JSON.stringify(
      Object.fromEntries(
        RADII.filter((r) => r.rem !== null).map((r) => [r.key, `${r.rem}rem`]),
      ),
    )};
    var radius = radii[localStorage.getItem(${JSON.stringify(
      RADIUS_STORAGE_KEY,
    )})];
    if (radius) d.style.setProperty(${JSON.stringify(RADIUS_VAR)}, radius);
    var scale = parseFloat(localStorage.getItem(${JSON.stringify(
      FONT_SCALE_STORAGE_KEY,
    )}));
    if (isFinite(scale) && scale !== ${DEFAULT_FONT_SCALE}) {
      scale = Math.min(${MAX_FONT_SCALE}, Math.max(${MIN_FONT_SCALE}, scale));
      d.style.setProperty(${JSON.stringify(FONT_SCALE_VAR)}, String(scale));
    }
    var css = localStorage.getItem(${JSON.stringify(CUSTOM_CSS_STORAGE_KEY)});
    if (css && css.trim()) {
      var s = document.createElement("style");
      s.id = ${JSON.stringify(CUSTOM_CSS_STYLE_ID)};
      s.textContent = css;
      document.head.appendChild(s);
    }
  } catch (e) {}
})();
`;

// ---------------------------------------------------------------------------
// Hook for Settings → Appearance
// ---------------------------------------------------------------------------

export function useAppearance(): {
  palette: PaletteName;
  fontScale: number;
  density: Density;
  radius: RadiusChoice;
  zoom: number;
  customCss: string;
  setPalette: (name: PaletteName) => void;
  setFontScale: (scale: number) => void;
  setDensity: (density: Density) => void;
  setRadius: (choice: RadiusChoice) => void;
  setZoom: (factor: number) => void;
  setCustomCss: (css: string) => void;
} {
  const [palette, setPaletteState] = useState<PaletteName>(DEFAULT_PALETTE);
  const [fontScale, setFontScaleState] = useState(DEFAULT_FONT_SCALE);
  const [density, setDensityState] = useState<Density>(DEFAULT_DENSITY);
  const [radius, setRadiusState] = useState<RadiusChoice>(DEFAULT_RADIUS);
  const [zoom, setZoomState] = useState(DEFAULT_ZOOM);
  const [customCss, setCustomCssState] = useState("");

  // Hydrate from localStorage on mount; the bootstrap script (and preload,
  // for zoom) already applied the saved values before paint.
  useEffect(() => {
    setPaletteState(loadPalette());
    setFontScaleState(loadFontScale());
    setDensityState(loadDensity());
    setRadiusState(loadRadius());
    setZoomState(loadZoom());
    setCustomCssState(loadCustomCss());
  }, []);

  function setPalette(name: PaletteName) {
    setPaletteState(name);
    writeLs(PALETTE_STORAGE_KEY, name);
    applyPalette(name);
  }

  function setFontScale(scale: number) {
    const s = clampFontScale(scale);
    setFontScaleState(s);
    writeLs(FONT_SCALE_STORAGE_KEY, String(s));
    applyFontScale(s);
  }

  function setDensity(value: Density) {
    setDensityState(value);
    writeLs(DENSITY_STORAGE_KEY, value);
    applyDensity(value);
  }

  function setRadius(choice: RadiusChoice) {
    setRadiusState(choice);
    writeLs(RADIUS_STORAGE_KEY, choice);
    applyRadius(choice);
  }

  function setZoom(factor: number) {
    const f = clampZoom(Math.round(factor * 10) / 10);
    setZoomState(f);
    writeLs(ZOOM_STORAGE_KEY, String(f));
    applyZoom(f);
  }

  function setCustomCss(css: string) {
    setCustomCssState(css);
    writeLs(CUSTOM_CSS_STORAGE_KEY, css);
    applyCustomCss(css);
  }

  return {
    palette,
    fontScale,
    density,
    radius,
    zoom,
    customCss,
    setPalette,
    setFontScale,
    setDensity,
    setRadius,
    setZoom,
    setCustomCss,
  };
}
