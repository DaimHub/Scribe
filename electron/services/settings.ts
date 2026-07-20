import { app, safeStorage } from "electron";
import path from "node:path";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { access } from "node:fs/promises";
import { constants } from "node:fs";

const SETTINGS_FILE = (): string =>
  path.join(app.getPath("userData"), "settings.json");

export type DisplayLanguage = "en" | "fr" | "es" | "de";
export type AiLanguage = "auto" | "en" | "fr" | "es" | "de";

/** Where a meeting's transcript comes from. "local" = record audio + WhisperX;
 *  "online" = pull a Google Meet transcript via the Calendar/Docs API. Purely a
 *  UI default that drives which capture action is primary — both paths stay
 *  available regardless. */
export type TranscriptionMode = "local" | "online";

export const DEFAULT_DISPLAY_LANGUAGE: DisplayLanguage = "en";
export const DEFAULT_AI_LANGUAGE: AiLanguage = "auto";
export type ClaudeHandoffVariant = "cli" | "desktop";
export const DEFAULT_CLAUDE_CODE_HANDOFF_VARIANT: ClaudeHandoffVariant = "cli";
export const DEFAULT_TRANSCRIPTION_MODE: TranscriptionMode = "local";

const DISPLAY_LANGUAGES: ReadonlySet<DisplayLanguage> = new Set([
  "en",
  "fr",
  "es",
  "de",
]);
const AI_LANGUAGES: ReadonlySet<AiLanguage> = new Set([
  "auto",
  "en",
  "fr",
  "es",
  "de",
]);
const TRANSCRIPTION_MODES: ReadonlySet<TranscriptionMode> = new Set([
  "local",
  "online",
]);

export interface LlmProviderConfig {
  /** Preferred variant of the "Claude copy" handoff command. */
  claude_code_handoff_variant: ClaudeHandoffVariant;
}

interface Settings {
  hf_token_enc?: string; // base64 of safeStorage-encrypted token
  preferred_whisper_model?: string;
  display_language?: DisplayLanguage;
  ai_language?: AiLanguage;
  /** Preferred variant for the "Claude copy" (claude-code-handoff) provider's
   *  copy-command: "cli" (terminal one-liner) or "desktop" (bare prompt). */
  claude_code_handoff_variant?: ClaudeHandoffVariant;
  /** Default transcription source surfaced by the top-bar selector. Drives the
   *  primary capture action only; both local + online paths remain usable. */
  transcription_mode?: TranscriptionMode;
  /** Absolute path to a folder the agent can read during notes generation.
   *  When provider=claude-code it's passed as `--add-dir`. Empty/unset
   *  disables KB access. */
  kb_filesystem_path?: string;
  /** Folder path for the shared company KB — a directory the USER manages
   *  (their own git clone / synced folder / Obsidian vault). Scribe only
   *  writes .md files into it; commit/push is the user's responsibility. This
   *  replaces the old "app clones a repo URL" model (which auto-pushed and
   *  could clobber the remote). */
  kb_company_path?: string;
  /** Set once the existing SQLite meetings have been exported to .md files
   *  (one-time migration to the file-native note layer). */
  kb_migrated?: boolean;
  /** Set once existing DB note content (summary/bullets/tasks/scratchpad) has
   *  been backfilled into the file-native .md files (one-time, before the DB
   *  note columns/tables are retired). */
  kb_notes_backfilled?: boolean;
  notes_templates?: NotesTemplatesState;
  /** Gate for write tools exposed by the bundled MCP server. The MCP server
   *  reads settings.json directly on every write call, so this can be
   *  toggled without restarting Claude Desktop. Default: false (read-only). */
  mcp_allow_writes?: boolean;
}

export interface NotesTemplatesState {
  /** Per-builtin-id overrides of the shipped `instructions` text. Missing
   *  entries mean the builtin renders with its seed text. Empty string is
   *  treated as "reset to seed" (caller normalizes this). */
  overrides: Record<string, string>;
  /** User-created templates. Builtins live in code; this array is purely
   *  custom entries identified by "custom:<uuid>" ids. */
  custom: Array<{ id: string; name: string; instructions: string }>;
  /** Active default template id. Falls back to "builtin:general" when
   *  missing or pointing at a deleted custom. */
  default_id?: string;
}

async function exists(p: string): Promise<boolean> {
  try {
    await access(p, constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

async function load(): Promise<Settings> {
  if (!(await exists(SETTINGS_FILE()))) return {};
  try {
    const raw = await readFile(SETTINGS_FILE(), "utf8");
    return JSON.parse(raw) as Settings;
  } catch {
    return {};
  }
}

async function save(s: Settings): Promise<void> {
  await mkdir(path.dirname(SETTINGS_FILE()), { recursive: true });
  await writeFile(SETTINGS_FILE(), JSON.stringify(s, null, 2), "utf8");
}

export async function setHfToken(token: string): Promise<void> {
  const s = await load();
  if (!safeStorage.isEncryptionAvailable()) {
    // Fallback (rare): store plain. The DB and settings live in user-only userData,
    // so this is still local-only.
    s.hf_token_enc = Buffer.from(`plain:${token}`, "utf8").toString("base64");
  } else {
    s.hf_token_enc = safeStorage.encryptString(token).toString("base64");
  }
  await save(s);
}

export async function getHfToken(): Promise<string | null> {
  const s = await load();
  if (!s.hf_token_enc) return null;
  const buf = Buffer.from(s.hf_token_enc, "base64");
  if (buf.toString("utf8").startsWith("plain:")) {
    return buf.toString("utf8").slice("plain:".length);
  }
  try {
    return safeStorage.decryptString(buf);
  } catch {
    return null;
  }
}

export async function hasHfToken(): Promise<boolean> {
  return (await getHfToken()) != null;
}

export async function clearHfToken(): Promise<void> {
  const s = await load();
  delete s.hf_token_enc;
  await save(s);
}

export async function getDisplayLanguage(): Promise<DisplayLanguage> {
  const s = await load();
  const v = s.display_language;
  return v && DISPLAY_LANGUAGES.has(v) ? v : DEFAULT_DISPLAY_LANGUAGE;
}

export async function setDisplayLanguage(lang: DisplayLanguage): Promise<void> {
  if (!DISPLAY_LANGUAGES.has(lang)) {
    throw new Error(`unknown display language: ${lang}`);
  }
  const s = await load();
  s.display_language = lang;
  await save(s);
}

export async function getAiLanguage(): Promise<AiLanguage> {
  const s = await load();
  const v = s.ai_language;
  return v && AI_LANGUAGES.has(v) ? v : DEFAULT_AI_LANGUAGE;
}

export async function setAiLanguage(lang: AiLanguage): Promise<void> {
  if (!AI_LANGUAGES.has(lang)) {
    throw new Error(`unknown AI language: ${lang}`);
  }
  const s = await load();
  s.ai_language = lang;
  await save(s);
}

// --- LLM handoff config -----------------------------------------------------
//
// Read-side returns a fully-populated config object with defaults applied so
// the caller (UI) never has to handle missing fields.

export async function getLlmProviderConfig(): Promise<LlmProviderConfig> {
  const s = await load();
  return {
    claude_code_handoff_variant:
      s.claude_code_handoff_variant || DEFAULT_CLAUDE_CODE_HANDOFF_VARIANT,
  };
}

export async function setClaudeCodeHandoffConfig(opts: {
  variant?: ClaudeHandoffVariant;
}): Promise<void> {
  const s = await load();
  if (opts.variant !== undefined) {
    s.claude_code_handoff_variant = opts.variant;
  }
  await save(s);
}

export async function getTranscriptionMode(): Promise<TranscriptionMode> {
  const s = await load();
  const v = s.transcription_mode;
  return v && TRANSCRIPTION_MODES.has(v) ? v : DEFAULT_TRANSCRIPTION_MODE;
}

export async function setTranscriptionMode(
  mode: TranscriptionMode,
): Promise<void> {
  if (!TRANSCRIPTION_MODES.has(mode)) {
    throw new Error(`unknown transcription mode: ${mode}`);
  }
  const s = await load();
  s.transcription_mode = mode;
  await save(s);
}

export async function getKbFilesystemPath(): Promise<string | null> {
  // Merged into a single KB folder: the notes agent reads the very folder where
  // notes are written + git-tracked (kb_company_path). Kept as a thin alias so
  // existing readers (llm.ts agent-gate/primer/MCP, claude-handoff, terminal
  // cwd) need no changes.
  return getKbCompanyPath();
}

export async function setKbFilesystemPath(p: string | null): Promise<void> {
  // Redirect to the company-path setter so the two legacy keys can't desync.
  await setKbCompanyPath(p);
}

export async function getKbMigrated(): Promise<boolean> {
  const s = await load();
  return s.kb_migrated === true;
}

export async function setKbMigrated(v: boolean): Promise<void> {
  const s = await load();
  s.kb_migrated = v;
  await save(s);
}

export async function getNotesBackfilled(): Promise<boolean> {
  const s = await load();
  return s.kb_notes_backfilled === true;
}

export async function setNotesBackfilled(v: boolean): Promise<void> {
  const s = await load();
  s.kb_notes_backfilled = v;
  await save(s);
}

export async function getKbCompanyPath(): Promise<string | null> {
  const s = await load();
  let v = s.kb_company_path?.trim();
  // Back-compat: legacy single-folder users only had kb_filesystem_path. Adopt
  // it as the canonical KB folder once, then it drives everything (notes, git,
  // perso/, and the agent read-root) and the legacy key is dropped.
  if (!v) {
    const legacy = s.kb_filesystem_path?.trim();
    if (legacy) {
      s.kb_company_path = legacy;
      delete s.kb_filesystem_path;
      await save(s);
      v = legacy;
    }
  }
  return v ? v : null;
}

export async function setKbCompanyPath(p: string | null): Promise<void> {
  const s = await load();
  const trimmed = p?.trim();
  if (!trimmed) {
    delete s.kb_company_path;
  } else {
    s.kb_company_path = trimmed;
  }
  await save(s);
}

// --- MCP server write gate -------------------------------------------------

export async function getMcpAllowWrites(): Promise<boolean> {
  const s = await load();
  return !!s.mcp_allow_writes;
}

export async function setMcpAllowWrites(allow: boolean): Promise<void> {
  const s = await load();
  s.mcp_allow_writes = !!allow;
  await save(s);
}

// --- Notes templates -------------------------------------------------------
//
// The templates module owns the schema and validation; this layer just
// persists raw state alongside the rest of Settings so we don't need a new
// file format. Defaults are filled in here so callers always see a fully
// populated state object.

export async function getNotesTemplatesState(): Promise<NotesTemplatesState> {
  const s = await load();
  const raw = s.notes_templates;
  return {
    overrides: raw?.overrides ?? {},
    custom: Array.isArray(raw?.custom) ? raw!.custom : [],
    default_id: raw?.default_id,
  };
}

export async function saveNotesTemplatesState(
  state: NotesTemplatesState,
): Promise<void> {
  const s = await load();
  s.notes_templates = {
    overrides: state.overrides,
    custom: state.custom,
    default_id: state.default_id,
  };
  await save(s);
}
