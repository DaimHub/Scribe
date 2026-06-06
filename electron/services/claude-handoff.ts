// Build a copy-paste command/prompt that hands a meeting off to the user's own
// INTERACTIVE Claude Code (CLI or desktop app). Interactive Claude Code — with
// the scribe MCP and the symphonics / scribe-mcp skills auto-loaded — produces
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
    "2. Sers-toi du skill symphonics et de la base de connaissance pour corriger TOUS les acronymes et le jargon métier mal transcrits.",
    "3. Écris le résultat DANS Scribe via le MCP scribe : mcp__scribe__set_summary (résumé exécutif + résumé + sections + décisions), mcp__scribe__set_bullets (key points), mcp__scribe__add_action_items (tâches — attribue chaque tâche à la vraie personne dès qu'elle est identifiable, même si plusieurs ont parlé via un micro de salle partagé), mcp__scribe__tag_meeting.",
    "",
    "Ne traite QUE cette réunion. N'invente rien qui ne soit pas dans le transcript ; les outils KB/MCP servent uniquement à corriger le vocabulaire métier et à identifier les personnes.",
  ].join("\n");

  let command: string;
  if (opts.variant === "cli") {
    const inner = `claude "${shellDoubleQuote(prompt)}"`;
    command = kbPath ? `cd "${shellDoubleQuote(kbPath)}" && ${inner}` : inner;
  } else {
    // Desktop: the bare prompt is the cleanest paste into a Claude Code
    // session; the dialog tells the user to open the KB as the workspace so
    // the symphonics project-skill loads.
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
