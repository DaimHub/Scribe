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
// conventions as in-app generation. The scaffold itself is written in the
// configured AI language (auto → English) so the instructions and the expected
// output language never contradict each other.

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
  /** Template actually injected into the prompt (explicit override > the
   *  meeting's stored template > global default). The handoff dialog seeds
   *  its picker from these. */
  templateId: string;
  templateName: string;
}

type ScaffoldLang = Exclude<AiLanguage, "auto">;

/** All prose the handoff prompt is built from, per AI language. Keeping the
 *  scaffold in the same language as the requested output avoids mixed-language
 *  prompts (which measurably degrade instruction-following) and makes the
 *  preview readable for the user who configured that language. */
interface HandoffScaffold {
  intro: (id: string, title: string, date: string) => string;
  contextHeader: string;
  templateLine: (name: string) => string;
  templateInstructions: (text: string) => string;
  speakersLine: (names: string) => string;
  languageExplicit: (langName: string) => string;
  languageAuto: string;
  tagsLine: (names: string) => string;
  stepsHeader: string;
  step1: (id: string) => string;
  step2: (kbHint: string) => string;
  step3: string;
  outro: string;
  kbHintWithSkills: (skills: string) => string;
  kbHintPlain: string;
  /** How to name each target language inside `languageExplicit`. */
  languageNames: Record<ScaffoldLang, string>;
  dateLocale: string;
}

const SCAFFOLDS: Record<ScaffoldLang, HandoffScaffold> = {
  en: {
    intro: (id, title, date) =>
      `Generate the notes for the Scribe meeting \`${id}\` — "${title}" (${date}).`,
    contextHeader: "Context:",
    templateLine: (name) => `- Notes template: ${name}.`,
    templateInstructions: (text) => `  Template instructions: ${text}`,
    speakersLine: (names) => `- Detected speakers: ${names}.`,
    languageExplicit: (lang) => `- Language: write EVERYTHING in ${lang}.`,
    languageAuto: "- Language: write in the transcript's language.",
    tagsLine: (names) =>
      `- Available tags (pick ONLY from these, exact spelling): ${names}.`,
    stepsHeader: "Steps:",
    step1: (id) =>
      `1. Read the transcript and the speakers via the scribe MCP (mcp__scribe__get_transcript and mcp__scribe__get_meeting on \`${id}\`).`,
    step2: (kbHint) =>
      `2. ${kbHint} to fix ALL mistranscribed acronyms and domain jargon.`,
    step3:
      "3. Write the result INTO Scribe via the scribe MCP: mcp__scribe__set_summary (executive summary + summary + sections + decisions), mcp__scribe__set_bullets (key points), mcp__scribe__add_action_items (tasks — assign each task to the real person whenever they are identifiable, even if several people spoke through a shared room mic), mcp__scribe__tag_meeting.",
    outro:
      "Only process THIS meeting. Do not invent anything that is not in the transcript; the KB/MCP tools are only there to fix domain vocabulary and identify people.",
    kbHintWithSkills: (skills) =>
      `Use the knowledge base and its skills (${skills})`,
    kbHintPlain: "Use the knowledge base",
    languageNames: { en: "English", fr: "French", es: "Spanish", de: "German" },
    dateLocale: "en-US",
  },
  fr: {
    intro: (id, title, date) =>
      `Génère les notes de la réunion Scribe \`${id}\` — « ${title} » (${date}).`,
    contextHeader: "Contexte :",
    templateLine: (name) => `- Modèle de notes : ${name}.`,
    templateInstructions: (text) => `  Consignes du modèle : ${text}`,
    speakersLine: (names) => `- Intervenants détectés : ${names}.`,
    languageExplicit: (lang) => `- Langue : écris TOUT en ${lang}.`,
    languageAuto: "- Langue : écris dans la langue du transcript.",
    tagsLine: (names) =>
      `- Tags disponibles (choisis uniquement parmi ceux-ci, orthographe exacte) : ${names}.`,
    stepsHeader: "Étapes :",
    step1: (id) =>
      `1. Lis le transcript et les intervenants via le MCP scribe (mcp__scribe__get_transcript et mcp__scribe__get_meeting sur \`${id}\`).`,
    step2: (kbHint) =>
      `2. ${kbHint} pour corriger TOUS les acronymes et le jargon métier mal transcrits.`,
    step3:
      "3. Écris le résultat DANS Scribe via le MCP scribe : mcp__scribe__set_summary (résumé exécutif + résumé + sections + décisions), mcp__scribe__set_bullets (key points), mcp__scribe__add_action_items (tâches — attribue chaque tâche à la vraie personne dès qu'elle est identifiable, même si plusieurs ont parlé via un micro de salle partagé), mcp__scribe__tag_meeting.",
    outro:
      "Ne traite QUE cette réunion. N'invente rien qui ne soit pas dans le transcript ; les outils KB/MCP servent uniquement à corriger le vocabulaire métier et à identifier les personnes.",
    kbHintWithSkills: (skills) =>
      `Sers-toi de la base de connaissance et de ses skills (${skills})`,
    kbHintPlain: "Sers-toi de la base de connaissance",
    languageNames: {
      en: "anglais",
      fr: "français",
      es: "espagnol",
      de: "allemand",
    },
    dateLocale: "fr-FR",
  },
  es: {
    intro: (id, title, date) =>
      `Genera las notas de la reunión de Scribe \`${id}\` — «${title}» (${date}).`,
    contextHeader: "Contexto:",
    templateLine: (name) => `- Plantilla de notas: ${name}.`,
    templateInstructions: (text) => `  Instrucciones de la plantilla: ${text}`,
    speakersLine: (names) => `- Participantes detectados: ${names}.`,
    languageExplicit: (lang) => `- Idioma: escribe TODO en ${lang}.`,
    languageAuto: "- Idioma: escribe en el idioma de la transcripción.",
    tagsLine: (names) =>
      `- Etiquetas disponibles (elige SOLO entre estas, ortografía exacta): ${names}.`,
    stepsHeader: "Pasos:",
    step1: (id) =>
      `1. Lee la transcripción y los participantes mediante el MCP scribe (mcp__scribe__get_transcript y mcp__scribe__get_meeting sobre \`${id}\`).`,
    step2: (kbHint) =>
      `2. ${kbHint} para corregir TODOS los acrónimos y la jerga del dominio mal transcritos.`,
    step3:
      "3. Escribe el resultado EN Scribe mediante el MCP scribe: mcp__scribe__set_summary (resumen ejecutivo + resumen + secciones + decisiones), mcp__scribe__set_bullets (puntos clave), mcp__scribe__add_action_items (tareas — asigna cada tarea a la persona real siempre que sea identificable, aunque varias hayan hablado por un micrófono de sala compartido), mcp__scribe__tag_meeting.",
    outro:
      "Procesa SOLO esta reunión. No inventes nada que no esté en la transcripción; las herramientas KB/MCP sirven únicamente para corregir el vocabulario del dominio e identificar a las personas.",
    kbHintWithSkills: (skills) =>
      `Usa la base de conocimiento y sus skills (${skills})`,
    kbHintPlain: "Usa la base de conocimiento",
    languageNames: {
      en: "inglés",
      fr: "francés",
      es: "español",
      de: "alemán",
    },
    dateLocale: "es-ES",
  },
  de: {
    intro: (id, title, date) =>
      `Erstelle die Notizen für das Scribe-Meeting \`${id}\` — „${title}“ (${date}).`,
    contextHeader: "Kontext:",
    templateLine: (name) => `- Notizvorlage: ${name}.`,
    templateInstructions: (text) => `  Anweisungen der Vorlage: ${text}`,
    speakersLine: (names) => `- Erkannte Sprecher: ${names}.`,
    languageExplicit: (lang) => `- Sprache: Schreibe ALLES auf ${lang}.`,
    languageAuto: "- Sprache: Schreibe in der Sprache des Transkripts.",
    tagsLine: (names) =>
      `- Verfügbare Tags (wähle NUR aus diesen, exakte Schreibweise): ${names}.`,
    stepsHeader: "Schritte:",
    step1: (id) =>
      `1. Lies das Transkript und die Sprecher über das scribe-MCP (mcp__scribe__get_transcript und mcp__scribe__get_meeting für \`${id}\`).`,
    step2: (kbHint) =>
      `2. ${kbHint}, um ALLE falsch transkribierten Akronyme und Fachjargon zu korrigieren.`,
    step3:
      "3. Schreibe das Ergebnis über das scribe-MCP direkt IN Scribe: mcp__scribe__set_summary (Executive Summary + Zusammenfassung + Abschnitte + Entscheidungen), mcp__scribe__set_bullets (Kernpunkte), mcp__scribe__add_action_items (Aufgaben — weise jede Aufgabe der echten Person zu, sobald sie identifizierbar ist, auch wenn mehrere über ein geteiltes Raummikrofon gesprochen haben), mcp__scribe__tag_meeting.",
    outro:
      "Bearbeite NUR dieses Meeting. Erfinde nichts, was nicht im Transkript steht; die KB/MCP-Tools dienen ausschließlich der Korrektur des Fachvokabulars und der Identifikation der Personen.",
    kbHintWithSkills: (skills) =>
      `Nutze die Wissensdatenbank und ihre Skills (${skills})`,
    kbHintPlain: "Nutze die Wissensdatenbank",
    languageNames: {
      en: "Englisch",
      fr: "Französisch",
      es: "Spanisch",
      de: "Deutsch",
    },
    dateLocale: "de-DE",
  },
};

/** Escape a string for safe embedding inside a double-quoted bash argument
 *  (only `\` `"` `$` and backtick are special there). */
function shellDoubleQuote(s: string): string {
  return s.replace(/([\\"$`])/g, "\\$1");
}

/** Flatten a template's multi-line instructions into a single paragraph. The
 *  FULL text rides along — the handoff prompt is the only channel the external
 *  Claude gets the template through, so truncating it would silently drop the
 *  user's custom instructions. The cap is a safety valve for pathological
 *  templates (the desktop deep link tops out at 14k chars total). */
function flattenInstructions(instructions: string, max = 4000): string {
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
  /** Per-call template override (the dialog's picker). Falls back to the
   *  meeting's stored template, then the global default — same resolution
   *  chain as in-app generation. */
  templateId?: string | null;
}): Promise<ClaudeHandoffResult> {
  const meeting = getMeeting(opts.meetingId);
  if (!meeting) throw new Error(`Meeting ${opts.meetingId} not found`);

  const [template, aiLanguage, kbPath] = await Promise.all([
    resolveTemplate(opts.templateId ?? meeting.notes_template_id),
    getAiLanguage(),
    getKbFilesystemPath(),
  ]);
  const speakerNames = listSpeakers(opts.meetingId)
    .map((s) => s.display_name)
    .filter((n): n is string => !!n);
  const tagNames = listAllTags().map((t) => t.name);
  const skillNames = await listKbSkillNames(kbPath);

  // Scaffold language = the configured AI output language; "auto" keeps the
  // scaffold in English (Claude's most reliable instruction language) and
  // tells it to match the transcript's language for the output.
  const s = SCAFFOLDS[aiLanguage === "auto" ? "en" : aiLanguage];
  // Reference whatever domain skills THIS KB actually ships (nothing hard-coded);
  // fall back to just "the knowledge base" when it has none.
  const kbHint =
    skillNames.length > 0
      ? s.kbHintWithSkills(skillNames.join(", "))
      : s.kbHintPlain;

  const dateStr = new Date(meeting.started_at_ms).toLocaleDateString(
    s.dateLocale,
    { weekday: "long", year: "numeric", month: "long", day: "numeric" },
  );

  const ctx: string[] = [];
  ctx.push(s.templateLine(template.name));
  if (template.instructions.trim()) {
    ctx.push(s.templateInstructions(flattenInstructions(template.instructions)));
  }
  if (speakerNames.length > 0) {
    ctx.push(s.speakersLine(speakerNames.join(", ")));
  }
  ctx.push(
    aiLanguage === "auto"
      ? s.languageAuto
      : s.languageExplicit(s.languageNames[aiLanguage]),
  );
  if (tagNames.length > 0) {
    ctx.push(s.tagsLine(tagNames.join(", ")));
  }

  const prompt = [
    s.intro(opts.meetingId, meeting.title, dateStr),
    "",
    s.contextHeader,
    ...ctx,
    "",
    s.stepsHeader,
    s.step1(opts.meetingId),
    s.step2(kbHint),
    s.step3,
    "",
    s.outro,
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
    templateId: template.id,
    templateName: template.name,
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
  templateId?: string | null;
}): Promise<ClaudeDeepLinks> {
  // Reuse the same meeting-aware prompt + resolved KB folder as the copy flow.
  const { prompt, kbPath } = await buildClaudeHandoff({
    meetingId: opts.meetingId,
    variant: "desktop",
    templateId: opts.templateId,
  });
  const qDesktop = encodeURIComponent(prompt.slice(0, DEEP_LINK_Q_MAX_DESKTOP));
  const folder = kbPath ? `&folder=${encodeURIComponent(kbPath)}` : "";
  return {
    desktopUrl: `claude://code/new?q=${qDesktop}${folder}`,
    kbPath: kbPath ?? null,
    prompt,
  };
}
