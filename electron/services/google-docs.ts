// Import a Google Meet transcript from the Gemini "meeting notes" Google Doc
// that Google auto-attaches to the calendar event. This is the fallback path
// for meetings the user was *invited to but didn't attend*: the Meet REST API
// only exposes conferences the account actually participated in, so an absentee
// is locked out there — but the notes Doc is shared with every invitee via
// Drive, so we can still read it.
//
// Two Google APIs, both on the existing calendar OAuth grant:
//   • Calendar API events.get → the event's Drive attachments (the Doc fileId)
//   • Docs API documents.get?includeTabsContent=true → the verbatim transcript.
//     Gemini Docs are *tabbed* (a "notes" tab + a "Transcription" tab); we read
//     ONLY the transcript tab. Gemini's own summary is intentionally ignored —
//     it mangles domain acronyms; our own notes pipeline re-summarizes instead.
//
// Requires the OAuth scope https://www.googleapis.com/auth/documents.readonly
// (added to OAUTH_SCOPES in calendar.ts — existing accounts must reconnect once
// to pick it up) and the Google Docs API enabled on the Cloud project.

import { getGoogleAccessToken } from "./calendar.js";

const GOOGLE_DOC_MIME = "application/vnd.google-apps.document";

export interface MeetDocAttachment {
  fileId: string;
  title: string;
  mimeType: string;
  /** The attachment title looks like a transcript (vs. a notes/summary doc). */
  looksLikeTranscript: boolean;
  /** Transcript lines the Doc actually holds, once probed (null = not probed).
   *  Gemini gives every session of an event an identically-titled Doc, so this
   *  is the only thing that tells the 3-line empty-room session apart from the
   *  real meeting. */
  entryCount?: number | null;
}

export interface DocTranscriptEntry {
  /** Display name of the speaker, or null for an unattributed line. */
  speaker: string | null;
  text: string;
  /** Ms from the start of the meeting (from the nearest "HH:MM:SS" anchor). */
  startMs: number;
}

export interface EventDocsInfo {
  title: string;
  startMs: number | null;
  endMs: number | null;
  attachments: MeetDocAttachment[];
}

async function googleGet(accountId: string, url: string): Promise<unknown> {
  const token = await getGoogleAccessToken(accountId);
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(
      `Google API ${new URL(url).pathname} failed: ${res.status} ${res.statusText} ${body.slice(0, 300)}`,
    );
  }
  return res.json();
}

interface CalendarEventAttachment {
  fileId?: string;
  fileUrl?: string;
  title?: string;
  mimeType?: string;
}
interface CalendarEventFull {
  summary?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
  attachments?: CalendarEventAttachment[];
}

function eventDateToMs(d?: {
  dateTime?: string;
  date?: string;
}): number | null {
  if (!d) return null;
  if (d.dateTime) return Date.parse(d.dateTime);
  if (d.date) return Date.parse(d.date + "T00:00:00");
  return null;
}

/** Fetch a calendar event (from the account's primary calendar) and return its
 *  Google Docs attachments — the Gemini notes/transcript Docs that Google
 *  attaches to Meet events — newest-transcript-looking first. */
export async function getEventDocs(
  accountId: string,
  sourceEventId: string,
): Promise<EventDocsInfo> {
  const url =
    `https://www.googleapis.com/calendar/v3/calendars/primary/events/` +
    encodeURIComponent(sourceEventId);
  const ev = (await googleGet(accountId, url)) as CalendarEventFull;
  const attachments: MeetDocAttachment[] = (ev.attachments ?? [])
    .filter((a) => a.mimeType === GOOGLE_DOC_MIME && a.fileId)
    .map((a) => {
      const title = a.title ?? "Document";
      return {
        fileId: a.fileId as string,
        title,
        mimeType: a.mimeType as string,
        looksLikeTranscript: /transcri/i.test(title),
      };
    })
    .sort(
      (a, b) =>
        Number(b.looksLikeTranscript) - Number(a.looksLikeTranscript),
    );
  return {
    title: ev.summary ?? "",
    startMs: eventDateToMs(ev.start),
    endMs: eventDateToMs(ev.end),
    attachments,
  };
}

// --- Docs API parsing -------------------------------------------------------

interface DocsTextRun {
  content?: string;
  textStyle?: { bold?: boolean };
}
interface DocsParagraphElement {
  textRun?: DocsTextRun;
}
interface DocsParagraph {
  elements?: DocsParagraphElement[];
  paragraphStyle?: { namedStyleType?: string };
}
interface DocsStructuralElement {
  paragraph?: DocsParagraph;
}
interface DocsBody {
  content?: DocsStructuralElement[];
}
interface DocsTab {
  tabProperties?: { title?: string };
  documentTab?: { body?: DocsBody };
  childTabs?: DocsTab[];
}
interface DocsDocument {
  title?: string;
  body?: DocsBody;
  tabs?: DocsTab[];
}

interface NamedBody {
  title: string;
  content: DocsStructuralElement[];
}

/** Flatten a (possibly nested) tab tree into [{title, content}]. */
function flattenTabs(tabs: DocsTab[], acc: NamedBody[]): void {
  for (const tab of tabs) {
    const content = tab.documentTab?.body?.content;
    if (content) acc.push({ title: tab.tabProperties?.title ?? "", content });
    if (tab.childTabs?.length) flattenTabs(tab.childTabs, acc);
  }
}

function paragraphText(p: DocsParagraph): string {
  return (p.elements ?? [])
    .map((e) => e.textRun?.content ?? "")
    .join("")
    .replace(/\n+$/, "");
}

const TIMESTAMP_RE = /^(\d{1,2}):(\d{2}):(\d{2})$/;

/** A "Speaker: text" turn line. The speaker label is everything up to the first
 *  colon (names contain none); the body is the rest. */
const SPEAKER_LINE_RE = /^([^:]{1,80}?):\s*(\S[\s\S]*)$/;

/** Split a paragraph into individual turn-lines. Gemini puts every speaker turn
 *  of a timestamp block in ONE paragraph, separated by *soft* line breaks
 *  (Shift+Enter), which the Docs API encodes as vertical tabs () inside
 *  the run text — NOT as separate paragraphs. Splitting on those (and any stray
 *  newlines) recovers one line per turn. */
function paragraphLines(p: DocsParagraph): string[] {
  return paragraphText(p)
    .split("\u000B")
    .flatMap((s) => s.split("\n"))
    .map((l) => l.trim())
    .filter(Boolean);
}

/** Number of "HH:MM:SS" section headings — the strong signal that a body is a
 *  verbatim transcript (Gemini's notes tab has none; its timestamps are inline
 *  links, not headings). */
function timestampHeadingCount(content: DocsStructuralElement[]): number {
  let n = 0;
  for (const el of content) {
    const p = el.paragraph;
    if (!p) continue;
    const style = p.paragraphStyle?.namedStyleType ?? "";
    if (style.startsWith("HEADING") && TIMESTAMP_RE.test(paragraphText(p).trim()))
      n++;
  }
  return n;
}

function speakerLineCount(content: DocsStructuralElement[]): number {
  let n = 0;
  for (const el of content) {
    if (!el.paragraph) continue;
    for (const line of paragraphLines(el.paragraph))
      if (SPEAKER_LINE_RE.test(line)) n++;
  }
  return n;
}

/** Parse a transcript body into speaker-attributed entries. "HH:MM:SS" lines
 *  advance the running timestamp; other headings (doc/tab titles, "… -
 *  Transcription", the trailing "Transcription terminée…") are skipped; a
 *  "Name: text" turn starts an entry; a paragraph with no speaker is appended
 *  to the previous turn (a wrapped line). */
function parseTranscriptBody(
  content: DocsStructuralElement[],
): DocTranscriptEntry[] {
  const entries: DocTranscriptEntry[] = [];
  let currentMs = 0;
  for (const el of content) {
    const p = el.paragraph;
    if (!p) continue;
    const text = paragraphText(p).trim();
    if (!text) continue;
    const ts = text.match(TIMESTAMP_RE);
    if (ts) {
      currentMs = (+ts[1] * 3600 + +ts[2] * 60 + +ts[3]) * 1000;
      continue;
    }
    const style = p.paragraphStyle?.namedStyleType ?? "NORMAL_TEXT";
    if (style.startsWith("HEADING") || style === "TITLE" || style === "SUBTITLE")
      continue;
    // One paragraph holds many turns (Gemini's soft line breaks) — split into
    // lines and parse each as its own "Name: text" turn.
    for (const line of paragraphLines(p)) {
      const m = line.match(SPEAKER_LINE_RE);
      if (m) {
        entries.push({
          speaker: m[1].trim(),
          text: m[2].trim(),
          startMs: currentMs,
        });
      } else if (entries.length > 0) {
        // Continuation of the previous turn (a wrapped line).
        entries[entries.length - 1].text += " " + line;
      }
      // else: leading prose before any speaker — drop it.
    }
  }
  return entries;
}

/** Fetch a Google Doc and parse its verbatim transcript into entries. Picks the
 *  "Transcription" tab of a tabbed Gemini notes Doc (falls back to the most
 *  speaker-dense body / the doc body). Returns [] if no transcript-like
 *  content is found. */
export async function fetchDocTranscript(
  accountId: string,
  fileId: string,
): Promise<DocTranscriptEntry[]> {
  const url =
    `https://docs.googleapis.com/v1/documents/` +
    encodeURIComponent(fileId) +
    `?includeTabsContent=true`;
  const doc = (await googleGet(accountId, url)) as DocsDocument;

  const bodies: NamedBody[] = [];
  if (doc.tabs?.length) flattenTabs(doc.tabs, bodies);
  if (doc.body?.content)
    bodies.push({ title: doc.title ?? "", content: doc.body.content });
  if (bodies.length === 0) return [];

  // Prefer a tab explicitly titled like a transcript; else the body with the
  // most "HH:MM:SS" section headings (a transcript has many; the notes tab has
  // none), tie-broken by speaker-line count.
  const titled = bodies.find((b) => /transcri/i.test(b.title));
  const score = (c: DocsStructuralElement[]) =>
    timestampHeadingCount(c) * 1000 + speakerLineCount(c);
  const chosen =
    titled ??
    bodies.reduce((best, b) =>
      score(b.content) > score(best.content) ? b : best,
    );
  // Only treat it as a transcript if it actually is one — otherwise the notes
  // tab's "Détails" bullets ("**Topic**: …") could be misread as turns. A false
  // negative just lets the caller move on to the event's other attached Doc.
  const isTranscript = !!titled || timestampHeadingCount(chosen.content) > 0;
  console.log(
    `[gdoc] tabs=[${bodies.map((b) => b.title || "·").join(", ")}] ` +
      `chosen="${chosen.title || "·"}" ` +
      `tsHeadings=${timestampHeadingCount(chosen.content)} ` +
      `speakerLines=${speakerLineCount(chosen.content)} ` +
      `isTranscript=${isTranscript}`,
  );
  if (!isTranscript) return [];
  const entries = parseTranscriptBody(chosen.content);
  console.log(`[gdoc] parsed ${entries.length} transcript entrie(s)`);
  return entries;
}
