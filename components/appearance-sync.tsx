"use client";

import { useEffect } from "react";

import {
  ACCENT_HUE_STORAGE_KEY,
  ACCENT_STORAGE_KEY,
  applyAccentChoice,
  loadAccentChoice,
  loadAccentHue,
} from "@/lib/accent";
import {
  applyCustomCss,
  applyDensity,
  applyFontScale,
  applyPalette,
  applyRadius,
  applyZoom,
  CUSTOM_CSS_STORAGE_KEY,
  DENSITY_STORAGE_KEY,
  FONT_SCALE_STORAGE_KEY,
  loadCustomCss,
  loadDensity,
  loadFontScale,
  loadPalette,
  loadRadius,
  loadZoom,
  PALETTE_STORAGE_KEY,
  RADIUS_STORAGE_KEY,
  ZOOM_STORAGE_KEY,
} from "@/lib/appearance";
import {
  applyMonoFont,
  applyUiFont,
  loadMonoFont,
  loadMonoFontCustom,
  loadUiFont,
  loadUiFontCustom,
  MONO_FONT_CUSTOM_STORAGE_KEY,
  MONO_FONT_STORAGE_KEY,
  UI_FONT_CUSTOM_STORAGE_KEY,
  UI_FONT_STORAGE_KEY,
} from "@/lib/fonts";

/** Mounted once in the root layout (inside ThemeProvider). Two jobs:
 *  1. Defensively re-apply the persisted zoom on mount (the preload already
 *     did it pre-paint; this covers plain-browser `next dev` where it's a
 *     no-op, and any future window the preload misses).
 *  2. Live-sync appearance across windows: `storage` events fire in every
 *     OTHER window sharing the origin, so a change made in the main window's
 *     settings immediately restyles the mini recorder/notification pills.
 *  Mini windows deliberately only follow color/font knobs — density, font
 *  scale, zoom and custom CSS would reflow their fixed-size layout. */
export function AppearanceSync() {
  useEffect(() => {
    const mini = window.location.pathname.includes("/mini/");
    if (!mini) {
      applyZoom(loadZoom());
      // Re-asserts the custom-CSS <style> position at the end of <head> in
      // case React's stylesheet hoisting reordered things during hydration.
      applyCustomCss(loadCustomCss());
    }

    function onStorage(e: StorageEvent) {
      switch (e.key) {
        case ACCENT_STORAGE_KEY:
        case ACCENT_HUE_STORAGE_KEY:
          applyAccentChoice(loadAccentChoice(), loadAccentHue());
          break;
        case UI_FONT_STORAGE_KEY:
        case UI_FONT_CUSTOM_STORAGE_KEY:
          applyUiFont(loadUiFont(), loadUiFontCustom());
          break;
        case MONO_FONT_STORAGE_KEY:
        case MONO_FONT_CUSTOM_STORAGE_KEY:
          applyMonoFont(loadMonoFont(), loadMonoFontCustom());
          break;
        case PALETTE_STORAGE_KEY:
          applyPalette(loadPalette());
          break;
        case FONT_SCALE_STORAGE_KEY:
          if (!mini) applyFontScale(loadFontScale());
          break;
        case DENSITY_STORAGE_KEY:
          if (!mini) applyDensity(loadDensity());
          break;
        case RADIUS_STORAGE_KEY:
          if (!mini) applyRadius(loadRadius());
          break;
        case ZOOM_STORAGE_KEY:
          if (!mini) applyZoom(loadZoom());
          break;
        case CUSTOM_CSS_STORAGE_KEY:
          if (!mini) applyCustomCss(loadCustomCss());
          break;
      }
    }

    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  return null;
}
