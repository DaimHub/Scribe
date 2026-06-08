import { app } from "electron";
import { mkdirSync, readFileSync } from "node:fs";
import path from "node:path";

/**
 * Path resolvers for the KB "vault" — the gitignored `<kb>/.scribe/` folder that
 * holds the SQLite DB + recorded audio. Co-locating them with the KB folder lets
 * every app instance pointed at the same KB share one workspace (instead of each
 * keeping a private DB/audio store under its own userData and diverging).
 *
 * Resolution is SYNC because `initDb()` needs the DB path before any async is
 * possible. When no KB is configured (the soft-gate "no KB yet" state) everything
 * falls back to the legacy per-instance userData location — recording is gated
 * off in that state, so the fallback DB only backs read-only views.
 */

/** Sync read of the configured KB folder (`kb_company_path`, with the legacy
 *  `kb_filesystem_path` fallback). Never throws — any error resolves to null. */
export function getKbCompanyPathSync(): string | null {
  try {
    const file = path.join(app.getPath("userData"), "settings.json");
    const raw = readFileSync(file, "utf8");
    const s = JSON.parse(raw) as {
      kb_company_path?: string;
      kb_filesystem_path?: string;
    };
    const v = s.kb_company_path?.trim() || s.kb_filesystem_path?.trim();
    return v || null;
  } catch {
    return null;
  }
}

/** The vault dir `<kb>/.scribe` when a KB is configured, else null. */
export function vaultDir(): string | null {
  const kb = getKbCompanyPathSync();
  return kb ? path.join(kb, ".scribe") : null;
}

/** Absolute path to the SQLite DB: in the KB vault when configured, else the
 *  legacy per-instance `<userData>/data/scribe.db`. Creates the parent dir. */
export function dbPath(): string {
  const v = vaultDir();
  if (v) {
    mkdirSync(v, { recursive: true });
    return path.join(v, "scribe.db");
  }
  const dir = path.join(app.getPath("userData"), "data");
  mkdirSync(dir, { recursive: true });
  return path.join(dir, "scribe.db");
}

/** Root dir holding per-meeting audio: `<kb>/.scribe/media` when configured, else
 *  the legacy `<userData>/meetings`. Does NOT mkdir — callers create the
 *  per-meeting subdir. */
export function mediaRoot(): string {
  const v = vaultDir();
  return v
    ? path.join(v, "media")
    : path.join(app.getPath("userData"), "meetings");
}

/** Per-meeting audio dir: `<mediaRoot>/<id>`. */
export function meetingMediaDir(id: string): string {
  return path.join(mediaRoot(), id);
}
