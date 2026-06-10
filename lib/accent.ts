"use client";

import { useEffect, useState } from "react";

// Accent colours. Hue presets map to a single OKLCH hue: the lightness/chroma
// for the `--primary` swatches live in app/globals.css (separate light + dark
// values) and reference `--scribe-accent-hue`; we only flip the hue here.
// Neutral presets (black / gray) can't be expressed as a hue (they need zero
// chroma and mode-dependent lightness), so they set a `data-scribe-accent`
// attribute instead, which globals.css turns into full --primary overrides
// with the light/dark inversion handled in CSS.
export type AccentName =
  | "indigo"
  | "violet"
  | "blue"
  | "teal"
  | "emerald"
  | "amber"
  | "rose"
  | "pink"
  | "black"
  | "gray";

/** What the picker stores: a preset, or "custom" + a free hue (0–360) kept
 *  under ACCENT_HUE_STORAGE_KEY. */
export type AccentChoice = AccentName | "custom";

export interface AccentDef {
  name: AccentName;
  /** OKLCH hue for colour presets; null marks a neutral (attribute-driven). */
  hue: number | null;
  /** Swatch shown in the picker — matches the dark-mode --primary lightness. */
  swatch: string;
}

export const ACCENTS: readonly AccentDef[] = [
  { name: "indigo", hue: 277.023, swatch: "oklch(0.55 0.22 277.023)" },
  { name: "violet", hue: 305, swatch: "oklch(0.55 0.22 305)" },
  { name: "pink", hue: 350, swatch: "oklch(0.6 0.22 350)" },
  { name: "rose", hue: 20, swatch: "oklch(0.6 0.22 20)" },
  { name: "amber", hue: 65, swatch: "oklch(0.7 0.18 65)" },
  { name: "emerald", hue: 155, swatch: "oklch(0.6 0.18 155)" },
  { name: "teal", hue: 195, swatch: "oklch(0.6 0.18 195)" },
  { name: "blue", hue: 245, swatch: "oklch(0.55 0.22 245)" },
  { name: "black", hue: null, swatch: "oklch(0.2 0 0)" },
  { name: "gray", hue: null, swatch: "oklch(0.6 0 0)" },
];

export const DEFAULT_ACCENT: AccentName = "indigo";
export const ACCENT_STORAGE_KEY = "scribe:accent";
export const ACCENT_HUE_STORAGE_KEY = "scribe:accentHue";
const ACCENT_ATTR = "data-scribe-accent";
const DEFAULT_HUE = 277.023;

export function isAccentName(value: unknown): value is AccentName {
  return typeof value === "string" && ACCENTS.some((a) => a.name === value);
}

export function isAccentChoice(value: unknown): value is AccentChoice {
  return value === "custom" || isAccentName(value);
}

export function hueFor(name: AccentName): number {
  return ACCENTS.find((a) => a.name === name)?.hue ?? DEFAULT_HUE;
}

/** Swatch colour for an arbitrary hue — same lightness/chroma as the presets. */
export function swatchForHue(hue: number): string {
  return `oklch(0.55 0.22 ${hue})`;
}

function normalizeHue(hue: number): number {
  if (!Number.isFinite(hue)) return DEFAULT_HUE;
  return Math.min(360, Math.max(0, hue));
}

/** Push a choice onto the document: neutrals toggle the data attribute,
 *  everything else clears it and sets the hue variable. */
export function applyAccentChoice(choice: AccentChoice, customHue?: number): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const def = choice === "custom" ? undefined : ACCENTS.find((a) => a.name === choice);
  if (def && def.hue === null) {
    root.setAttribute(ACCENT_ATTR, def.name);
    return;
  }
  root.removeAttribute(ACCENT_ATTR);
  const hue =
    choice === "custom"
      ? normalizeHue(customHue ?? loadAccentHue())
      : (def?.hue ?? DEFAULT_HUE);
  root.style.setProperty("--scribe-accent-hue", String(hue));
}

export function loadAccentChoice(): AccentChoice {
  if (typeof window === "undefined") return DEFAULT_ACCENT;
  try {
    const raw = window.localStorage.getItem(ACCENT_STORAGE_KEY);
    return isAccentChoice(raw) ? raw : DEFAULT_ACCENT;
  } catch {
    return DEFAULT_ACCENT;
  }
}

export function loadAccentHue(): number {
  if (typeof window === "undefined") return DEFAULT_HUE;
  try {
    const raw = window.localStorage.getItem(ACCENT_HUE_STORAGE_KEY);
    const n = raw === null ? NaN : Number.parseFloat(raw);
    return Number.isFinite(n) ? normalizeHue(n) : DEFAULT_HUE;
  } catch {
    return DEFAULT_HUE;
  }
}

export function saveAccentChoice(choice: AccentChoice): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(ACCENT_STORAGE_KEY, choice);
  } catch {
    /* ignore */
  }
}

export function saveAccentHue(hue: number): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(ACCENT_HUE_STORAGE_KEY, String(hue));
  } catch {
    /* ignore */
  }
}

/** Inline script that applies the saved accent before first paint — avoids a
 *  flash of the default indigo when the user picked something else. */
export const ACCENT_BOOTSTRAP_SCRIPT = `
(function(){
  try {
    var d = document.documentElement;
    var raw = localStorage.getItem(${JSON.stringify(ACCENT_STORAGE_KEY)});
    var neutrals = ${JSON.stringify(
      Object.fromEntries(
        ACCENTS.filter((a) => a.hue === null).map((a) => [a.name, 1]),
      ),
    )};
    if (raw && neutrals[raw]) {
      d.setAttribute(${JSON.stringify(ACCENT_ATTR)}, raw);
      return;
    }
    var map = ${JSON.stringify(
      Object.fromEntries(
        ACCENTS.filter((a) => a.hue !== null).map((a) => [a.name, a.hue]),
      ),
    )};
    var hue;
    if (raw === "custom") {
      hue = parseFloat(localStorage.getItem(${JSON.stringify(
        ACCENT_HUE_STORAGE_KEY,
      )}));
      if (!isFinite(hue)) hue = ${JSON.stringify(DEFAULT_HUE)};
      hue = Math.min(360, Math.max(0, hue));
    } else {
      hue = (raw && map[raw]) || ${JSON.stringify(DEFAULT_HUE)};
    }
    d.style.setProperty('--scribe-accent-hue', String(hue));
  } catch (e) {}
})();
`;

export function useAccent(): {
  accent: AccentChoice;
  customHue: number;
  setAccent: (choice: AccentChoice) => void;
  setCustomHue: (hue: number) => void;
} {
  const [accent, setAccentState] = useState<AccentChoice>(DEFAULT_ACCENT);
  const [customHue, setCustomHueState] = useState(DEFAULT_HUE);

  // Hydrate from localStorage on mount. The bootstrap script already pushed
  // the saved accent onto the document root before paint, so we only need to
  // sync React state here.
  useEffect(() => {
    setAccentState(loadAccentChoice());
    setCustomHueState(loadAccentHue());
  }, []);

  function setAccent(choice: AccentChoice) {
    setAccentState(choice);
    saveAccentChoice(choice);
    applyAccentChoice(choice, customHue);
  }

  function setCustomHue(hue: number) {
    const h = normalizeHue(hue);
    setCustomHueState(h);
    saveAccentHue(h);
    if (accent === "custom") applyAccentChoice("custom", h);
  }

  return { accent, customHue, setAccent, setCustomHue };
}
