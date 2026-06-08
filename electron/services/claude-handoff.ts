// Build a copy-paste command/prompt that hands a meeting off to the user's own
// INTERACTIVE Claude Code (CLI or desktop app). Interactive Claude Code — with
// the scribe MCP and the KB's own skills (scribe-mcp + any domain skill) auto-loaded — produces
// markedly better, more consistent notes than the embedded headless `claude -p`
// (which decides per run whether to even use its tools). Rather than ship a
// weaker embedded agent, we generate a prompt the user runs in their real
// Claude Code: it reads the transcript over the scribe MCP, normalizes the
// domain jargon via the KB skill, and writes the notes straight back into
// Scribe through the scribe MCP write tools.
//
// The prompt is meeting-aware (title, date, notes template, participants,
// target language, the user's tag vocabulary) so the handoff respects the same
// conventions as in-app generation.

import { getMeeting, listAllTags, listSpeakers } from "./db.js";
import { resolveTemplate } from "./notes-templates.js";
import {
  getAiLanguage,
  getKbFilesystemPath,
  type AiLanguage,
} from "./settings.js";
import { readdir } from "node:fs/promises";
import { join } from "node:path";

export type ClaudeHandoffVariant = "cli" | "desktop";

export interface ClaudeHandoffResult {
  variant: ClaudeHandoffVariant;
  /** The full payload to copy. For "cli", a `cd … && claude "…"` one-liner;
   *  for "desktop", the bare prompt to paste into a Claude Code session. */
  command: string;
  /** The inner instruction, surfaced as a preview regardless of variant. */
  prompt: string;
  meetingTitle: string;
  /** Resolved KB folder — the CLI variant `cd`s here so the project skill +
   *  KB load; the desktop variant tells the user to open it as the workspace. */
  kbPath: string | null;
}

const LANGUAGE_NAME: Record<Exclude<AiLanguage, "auto">, string> = {
  en: "anglais",
  fr: "français",
  es: "espagnol",
  de: "allemand",
};

/** Escape a string for safe embedding inside a double-quoted bash argument
 *  (only `\` `"` `$` and backtick are special there). */
function shellDoubleQuote(s: string): string {
  return s.replace(/([\\"$`])/g, "\\$1");
}

/** Collapse a template's multi-line instructions into a compact one-paragraph
 *  hint — the handoff references the template by name + gist, not its full
 *  body (which the in-app generator injects). */
function condense(instructions: string, max = 600): string {
  const t = instructions.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max).trimEnd()}…` : t;
}

/** Names of the KB's project skills (`<kb>/.claude/skills/<name>/`). The CLI
 *  handoff `cd`s into the KB so interactive Claude auto-loads these by their
 *  description; naming them in the prompt is an extra nudge to actually use the
 *  domain skill. Empty when the KB has none (or there's no KB) — the prompt
 *  then just points at the knowledge base itself. Nothing is hard-coded: the
 *  handoff surfaces whatever skills THIS KB happens to ship. */
async function listKbSkillNames(kbPath: string | null): Promise<string[]> {
  if (!kbPath) return [];
  try {
    const entries = await readdir(join(kbPath, ".claude", "skills"), {
      withFileTypes: true,
    });
    return entries.filter((e) => e.isDirectory()).map((e) => e.name);
  } catch {
    return [];
  }
}

export async function buildClaudeHandoff(opts: {
  meetingId: string;
  variant: ClaudeHandoffVariant;
}): Promise<ClaudeHandoffResult> {
  const meeting = getMeeting(opts.meetingId);
  if (!meeting) throw new Error(`Meeting ${opts.meetingId} not found`);

  const [template, aiLanguage, kbPath] = await Promise.all([
    resolveTemplate(meeting.notes_template_id),
    getAiLanguage(),
    getKbFilesystemPath(),
  ]);
  const speakerNames = listSpeakers(opts.meetingId)
    .map((s) => s.display_name)
    .filter((n): n is string => !!n);
  const tagNames = listAllTags().map((t) => t.name);
  const skillNames = await listKbSkillNames(kbPath);
  // Reference whatever domain skills THIS KB actually ships (nothing hard-coded);
  // fall back to just "the knowledge base" when it has none.
  const kbHint =
    skillNames.length > 0
      ? `Sers-toi de la base de connaissance et de ses skills (${skillNames.join(", ")})`
      : "Sers-toi de la base de connaissance";

  const dateStr = new Date(meeting.started_at_ms).toLocaleDateString("fr-FR", {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  });
  const langName = aiLanguage === "auto" ? null : LANGUAGE_NAME[aiLanguage];

  const ctx: string[] = [];
  ctx.push(`- Modèle de notes : ${template.name}.`);
  if (template.instructions.trim()) {
    ctx.push(`  Consignes du modèle : ${condense(template.instructions)}`);
  }
  if (speakerNames.length > 0) {
    ctx.push(`- Intervenants détectés : ${speakerNames.join(", ")}.`);
  }
  ctx.push(
    langName
      ? `- Langue : écris TOUT en ${langName}.`
      : "- Langue : écris dans la langue du transcript.",
  );
  if (tagNames.length > 0) {
    ctx.push(
      `- Tags disponibles (choisis uniquement parmi ceux-ci, orthographe exacte) : ${tagNames.join(", ")}.`,
    );
  }

  const prompt = [
    `Génère les notes de la réunion Scribe \`${opts.meetingId}\` — « ${meeting.title} » (${dateStr}).`,
    "",
    "Contexte :",
    ...ctx,
    "",
    "Étapes :",
    `1. Lis le transcript et les intervenants via le MCP scribe (mcp__scribe__get_transcript et mcp__scribe__get_meeting sur \`${opts.meetingId}\`).`,
    `2. ${kbHint} pour corriger TOUS les acronymes et le jargon métier mal transcrits.`,
    "3. Écris le résultat DANS Scribe via le MCP scribe : mcp__scribe__set_summary (résumé exécutif + résumé + sections + décisions), mcp__scribe__set_bullets (key points), mcp__scribe__add_action_items (tâches — attribue chaque tâche à la vraie personne dès qu'elle est identifiable, même si plusieurs ont parlé via un micro de salle partagé), mcp__scribe__tag_meeting.",
    "",
    "Ne traite QUE cette réunion. N'invente rien qui ne soit pas dans le transcript ; les outils KB/MCP servent uniquement à corriger le vocabulaire métier et à identifier les personnes.",
  ].join("\n");

  let command: string;
  if (opts.variant === "cli") {
    // Collapse the prompt to a SINGLE line for the shell command. Embedding the
    // multi-line prompt inside `claude "…"` makes an interactive shell drop into
    // `dquote>` continuation on every newline (with ZLE re-render corruption)
    // when the command is typed/pasted into the embedded terminal or Terminal.app.
    // Newlines are cosmetic for the model, so flatten them to spaces.
    const cliPrompt = prompt.replace(/\s*\n\s*/g, " ").trim();
    const inner = `claude "${shellDoubleQuote(cliPrompt)}"`;
    command = kbPath ? `cd "${shellDoubleQuote(kbPath)}" && ${inner}` : inner;
  } else {
    // Desktop: the bare prompt is the cleanest paste into a Claude Code
    // session; the dialog tells the user to open the KB as the workspace so
    // the KB's project skills load.
    command = prompt;
  }

  return {
    variant: opts.variant,
    command,
    prompt,
    meetingTitle: meeting.title,
    kbPath: kbPath ?? null,
  };
}

/** Deep link that opens the Claude desktop app with the handoff prompt prefilled. */
export interface ClaudeDeepLinks {
  /** claude://code/new — opens the Claude desktop (GUI) app. */
  desktopUrl: string;
  kbPath: string | null;
  prompt: string;
}

// q-param cap: claude://code/new accepts ≤14000 chars.
const DEEP_LINK_Q_MAX_DESKTOP = 14000;

/** Build the `claude://code/new` deep link for a meeting handoff. The prompt is
 *  prefilled into the Claude desktop app but NOT auto-sent (the user reviews +
 *  hits Enter), so no accessibility permission or synthetic keystrokes are involved. */
export async function buildClaudeDeepLinks(opts: {
  meetingId: string;
}): Promise<ClaudeDeepLinks> {
  // Reuse the same meeting-aware prompt + resolved KB folder as the copy flow.
  const { prompt, kbPath } = await buildClaudeHandoff({
    meetingId: opts.meetingId,
    variant: "desktop",
  });
  const qDesktop = encodeURIComponent(prompt.slice(0, DEEP_LINK_Q_MAX_DESKTOP));
  const folder = kbPath ? `&folder=${encodeURIComponent(kbPath)}` : "";
  return {
    desktopUrl: `claude://code/new?q=${qDesktop}${folder}`,
    kbPath: kbPath ?? null,
    prompt,
  };
}
