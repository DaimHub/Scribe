// Ingest a Google Meet conference's transcript into Scribe as a first-class
// meeting (no local audio). Mirrors the WhisperX ingestion (write transcript
// segments + speakers to SQLite) but the speakers arrive already named, so we
// map each participant to a person by display name and skip voice matching
// entirely. Then it optionally runs the existing notes pipeline — the .md note
// output is identical regardless of source (recording vs Meet).

import {
  createImportedMeeting,
  findPersonByDisplayName,
  getMeeting,
  insertTranscriptSegment,
  setSpeakerMatch,
  setTitle,
  upsertSpeaker,
} from "./db.js";
import { addToLibrary } from "./voice-match.js";
import { autoLinkMeeting } from "./calendar.js";
import {
  findConferencesByMeetingCode,
  getConferenceRecord,
  listParticipants,
  listTranscriptEntries,
  listTranscripts,
  participantDisplayName,
} from "./meet.js";
import type { MeetParticipant } from "./meet.js";
import { fetchDocTranscript, getEventDocs } from "./google-docs.js";
import type { DocTranscriptEntry } from "./google-docs.js";

export interface MeetImportResult {
  meetingId: string;
  /** A meeting for this conference already existed; ingestion was skipped. */
  alreadyExisted: boolean;
  segments: number;
  speakers: number;
  notesGenerated: boolean;
}

/** Last path segment of a Meet resource name (conferenceRecords/abc → abc). */
function lastSegment(resourceName: string): string {
  const parts = resourceName.split("/");
  return parts[parts.length - 1] || resourceName;
}

function toMs(ts: string | undefined, fallback: number): number {
  if (!ts) return fallback;
  const ms = Date.parse(ts);
  return Number.isFinite(ms) ? ms : fallback;
}

// --- Shared ingestion steps (the parts identical across both importers) -----

/** Idempotency guard: an existing row for this id means the conference/doc was
 *  already ingested — return the skip result, else null to proceed. */
function alreadyImported(meetingId: string): MeetImportResult | null {
  if (!getMeeting(meetingId)) return null;
  return {
    meetingId,
    alreadyExisted: true,
    segments: 0,
    speakers: 0,
    notesGenerated: false,
  };
}

/** Create the meeting row (status 'diarized', source 'meet', no audio) and
 *  return the date string + placeholder title used by title resolution. */
function createMeetMeetingRow(
  meetingId: string,
  times: {
    startedAtMs: number;
    endedAtMs: number | null;
    durationMs: number | null;
  },
): { meetingDate: string; placeholderTitle: string } {
  const meetingDate = new Date(times.startedAtMs).toLocaleDateString();
  const placeholderTitle = `Google Meet — ${meetingDate}`;
  createImportedMeeting({
    id: meetingId,
    title: placeholderTitle,
    startedAtMs: times.startedAtMs,
    endedAtMs: times.endedAtMs,
    durationMs: times.durationMs,
    source: "meet",
  });
  return { meetingDate, placeholderTitle };
}

/** Auto-link to a calendar event by time overlap, then set the title. Priority:
 *  explicit title > fallback (e.g. the Gemini doc's event title) > linked
 *  calendar event title > placeholder. The date is appended so recurring
 *  meetings (reused names) stay distinguishable. renameIfAuto:false because the
 *  recording auto-title heuristic doesn't recognize the Meet placeholder. */
function linkAndSetTitle(
  meetingId: string,
  opts: {
    explicitTitle?: string;
    fallbackTitle?: string;
    meetingDate: string;
    placeholderTitle: string;
  },
): void {
  let linkedTitle: string | null = null;
  try {
    const link = autoLinkMeeting({ meetingId, renameIfAuto: false });
    if (link.linked && link.event?.title) linkedTitle = link.event.title;
  } catch {
    // non-fatal: the meeting is fully usable without a calendar link.
  }
  const baseTitle =
    opts.explicitTitle?.trim() || opts.fallbackTitle?.trim() || linkedTitle;
  const resolvedTitle = baseTitle
    ? `${baseTitle} — ${opts.meetingDate}`
    : opts.placeholderTitle;
  if (resolvedTitle !== opts.placeholderTitle) {
    setTitle(meetingId, resolvedTitle);
  }
}

/**
 * Import one Google Meet conference record into Scribe.
 * The Scribe meeting id IS the conference record id, so re-importing the same
 * conference is idempotent (an existing row short-circuits re-ingestion).
 */
export async function importMeetConference(opts: {
  accountId: string;
  conferenceName: string;
  /** Authoritative title from the calendar event, when the caller knows it
   *  (the per-event "Fetch transcript" button). Wins over the time-matched
   *  calendar event and the placeholder. */
  title?: string;
  autoGenerateNotes?: boolean;
}): Promise<MeetImportResult> {
  const { accountId, conferenceName } = opts;
  const meetingId = lastSegment(conferenceName);

  const existing = alreadyImported(meetingId);
  if (existing) return existing;

  // 1. Pull the conference, its transcript, the entries, and the participants.
  const conference = await getConferenceRecord(accountId, conferenceName);
  const transcripts = await listTranscripts(accountId, conferenceName);
  const ready =
    transcripts.find((t) => t.state === "FILE_GENERATED") ?? transcripts[0];
  if (!ready) {
    throw new Error(
      "Cette réunion Meet n'a pas de transcript (transcription non activée, ou pas encore généré).",
    );
  }
  const [entries, participants] = await Promise.all([
    listTranscriptEntries(accountId, ready.name),
    listParticipants(accountId, conferenceName),
  ]);
  if (entries.length === 0) {
    throw new Error("Le transcript Meet est vide.");
  }

  const startedAtMs = toMs(conference.startTime, Date.now());
  const endedAtMs = conference.endTime
    ? toMs(conference.endTime, startedAtMs)
    : null;
  const durationMs =
    endedAtMs != null ? Math.max(0, endedAtMs - startedAtMs) : null;

  // 2. Create the meeting row. The real title is resolved in step 5
  //    (caller-supplied event title, or the time-matched calendar event); the
  //    placeholder is the last-resort shown when neither is available.
  const { meetingDate, placeholderTitle } = createMeetMeetingRow(meetingId, {
    startedAtMs,
    endedAtMs,
    durationMs,
  });

  // 3. One per-meeting speaker per participant that actually spoke, each bound
  //    to a person (by display name — Meet exposes no email).
  const participantByName = new Map<string, MeetParticipant>();
  for (const p of participants) participantByName.set(p.name, p);

  const speakerIdByParticipant = new Map<string, string>();
  const ensureSpeaker = (participantName: string): string => {
    const cached = speakerIdByParticipant.get(participantName);
    if (cached) return cached;
    const speakerId = lastSegment(participantName);
    const p = participantByName.get(participantName);
    const displayName = p ? participantDisplayName(p) : "Participant";
    upsertSpeaker(meetingId, speakerId, displayName);
    const found = findPersonByDisplayName(displayName);
    const personId = found
      ? found.id
      : addToLibrary({
          displayName,
          embedding: null,
          sampleClipPath: null,
          email: null,
        }).id;
    setSpeakerMatch({
      meetingId,
      speakerId,
      voiceLibraryId: personId,
      matchConfidence: 1.0,
      needsReview: false,
      displayName,
    });
    speakerIdByParticipant.set(participantName, speakerId);
    return speakerId;
  };

  // 4. Segments, in chronological order, with ms relative to conference start.
  const sorted = [...entries].sort(
    (a, b) => toMs(a.startTime, 0) - toMs(b.startTime, 0),
  );
  let segIdx = 0;
  for (const e of sorted) {
    const speakerId = e.participant ? ensureSpeaker(e.participant) : null;
    const segStart = Math.max(0, toMs(e.startTime, startedAtMs) - startedAtMs);
    const segEnd = Math.max(
      segStart,
      toMs(e.endTime, startedAtMs) - startedAtMs,
    );
    insertTranscriptSegment({
      meeting_id: meetingId,
      segment_idx: segIdx,
      start_ms: segStart,
      end_ms: segEnd,
      speaker_id: speakerId,
      text: e.text ?? "",
    });
    segIdx += 1;
  }

  // 5. Link to a calendar event by time overlap and set the title.
  linkAndSetTitle(meetingId, {
    explicitTitle: opts.title,
    meetingDate,
    placeholderTitle,
  });

  // Note generation now happens externally via the Claude Code handoff, not in
  // the app — Meet import only ingests the meeting + transcript.
  return {
    meetingId,
    alreadyExisted: false,
    segments: segIdx,
    speakers: speakerIdByParticipant.size,
    notesGenerated: false,
  };
}

/** Max gap (ms) between a conference's start and the caller's `nearMs` for the
 *  conference to count as "the one this event asked for". Recurring meetings
 *  reuse a single Meet code, so occurrences are ≥1 day apart — 4h is wide
 *  enough to absorb a late start yet never reaches an adjacent day. Matches
 *  MATCH_WINDOW_MS in calendar.ts. */
const MEET_MATCH_WINDOW_MS = 4 * 60 * 60 * 1000;

/** Resolve a meeting code (parsed from a calendar event's Meet link) to a
 *  conference and import it. When the caller pins the event time via `nearMs`
 *  we require the conference to actually overlap that event: a recurring daily
 *  reuses one Meet code, so picking "closest to nearMs" alone silently falls
 *  back to *yesterday's* conference whenever today's hasn't been published to
 *  the Meet API yet (transcripts can lag the meeting by minutes to hours).
 *  Better to tell the user it isn't ready than to import the wrong day. */
export async function importMeetByMeetingCode(opts: {
  accountId: string;
  meetingCode: string;
  nearMs?: number;
  /** Override the default ±MEET_MATCH_WINDOW_MS match window. */
  windowMs?: number;
  title?: string;
  autoGenerateNotes?: boolean;
}): Promise<MeetImportResult> {
  const conferences = await findConferencesByMeetingCode(
    opts.accountId,
    opts.meetingCode,
  );
  if (conferences.length === 0) {
    throw new Error(
      `Aucune conférence Meet trouvée pour le code ${opts.meetingCode} (réunion terminée et transcrite ?).`,
    );
  }
  const near = opts.nearMs ?? Date.now();
  const windowMs = opts.windowMs ?? MEET_MATCH_WINDOW_MS;
  // Diagnostic: what the Meet API actually exposes for this code, and how far
  // each conference is from the event we asked for. If today's occurrence is
  // missing here, the API simply hasn't published it to this account yet.
  console.log(
    `[meet] code=${opts.meetingCode} near=${new Date(near).toISOString()} — ` +
      `${conferences.length} conférence(s): ` +
      conferences
        .map((c) => {
          const dh = c.startTime
            ? ((toMs(c.startTime, 0) - near) / 3_600_000).toFixed(1)
            : "?";
          return `${c.startTime ?? "?"} (${dh}h)`;
        })
        .join(", "),
  );
  const candidates =
    opts.nearMs != null
      ? conferences.filter(
          (c) => Math.abs(toMs(c.startTime, 0) - near) <= windowMs,
        )
      : conferences;
  if (candidates.length === 0) {
    throw new Error(
      "La conférence Meet de cet évènement n'est pas encore disponible via l'API Google Meet. " +
        "Deux causes possibles : (1) le transcript n'est pas encore propagé (quelques minutes à plusieurs heures après la réunion) ; " +
        "(2) ton compte n'a pas accès à l'enregistrement de cette occurrence — l'API ne renvoie que les conférences auxquelles ton compte a participé, et l'accès au transcript est souvent réservé à l'hôte. " +
        "Le bouton « Importer depuis Meet » liste ce que l'API expose réellement pour ton compte.",
    );
  }
  // Rank by DURATION, not proximity: joining at the scheduled time, finding
  // nobody, leaving and rejoining 30min later produces two conference records
  // for one event — and the abandoned one starts nearest `near`, so "closest to
  // nearMs" reliably picks the empty session. The real meeting is the long one;
  // proximity only breaks ties. Then try them in order, because the longest
  // session isn't always the one Meet actually transcribed.
  const durationOf = (c: { startTime?: string; endTime?: string }) =>
    Math.max(0, toMs(c.endTime, 0) - toMs(c.startTime, 0));
  const ranked = candidates
    .slice()
    .sort(
      (a, b) =>
        durationOf(b) - durationOf(a) ||
        Math.abs(toMs(a.startTime, 0) - near) -
          Math.abs(toMs(b.startTime, 0) - near),
    );
  console.log(
    `[meet] ${ranked.length} candidat(s) dans la fenêtre, par durée: ` +
      ranked
        .map(
          (c) =>
            `${c.startTime ?? "?"} (${Math.round(durationOf(c) / 60000)}min)`,
        )
        .join(", "),
  );
  let firstError: unknown;
  for (const c of ranked) {
    try {
      return await importMeetConference({
        accountId: opts.accountId,
        conferenceName: c.name,
        title: opts.title,
        autoGenerateNotes: opts.autoGenerateNotes,
      });
    } catch (err) {
      // No transcript / empty transcript on this session — try the next one.
      firstError ??= err;
    }
  }
  throw firstError;
}

/**
 * Import a Meet transcript from the Gemini "meeting notes" Doc attached to a
 * calendar event — the fallback for meetings the user was invited to but didn't
 * attend, where the Meet REST API returns nothing. We read ONLY the verbatim
 * transcript and run our own notes pipeline; Gemini's summary is deliberately
 * ignored (it mangles domain acronyms). The Scribe meeting id is derived from
 * the calendar event id, so re-importing the same event is idempotent.
 */
export async function importFromGeminiDoc(opts: {
  accountId: string;
  sourceEventId: string;
  fileId: string;
  /** Authoritative title; falls back to the event title then a placeholder. */
  title?: string;
  autoGenerateNotes?: boolean;
}): Promise<MeetImportResult> {
  const { accountId, sourceEventId, fileId } = opts;

  // 1. Event metadata (title + times). The transcript lives in one of the
  //    event's attached Google Docs — Gemini attaches a Doc PER MEET SESSION
  //    (join early to an empty room, leave, rejoin ⇒ two Docs) plus, per
  //    session, a notes-only and a notes+transcript variant, all sharing the
  //    same "Notes de Gemini" title. So we probe every attachment and keep the
  //    RICHEST transcript: taking the first non-empty one imports the 3-line
  //    abandoned session and the user has no way to tell the Docs apart.
  const eventInfo = await getEventDocs(accountId, sourceEventId);
  const candidates = [
    fileId,
    ...eventInfo.attachments.map((a) => a.fileId).filter((id) => id !== fileId),
  ];
  const probed = await Promise.all(
    candidates.map(async (fid) => ({
      fileId: fid,
      entries: await fetchDocTranscript(accountId, fid).catch(
        () => [] as DocTranscriptEntry[],
      ),
    })),
  );
  console.log(
    `[gdoc] ${probed.length} pièce(s) jointe(s): ` +
      probed.map((p) => `${p.fileId}=${p.entries.length}`).join(", "),
  );
  // probed[0] is the Doc the user clicked — it wins whenever it holds a real
  // transcript (the picker shows line counts, so the click is informed); the
  // richest sibling only steps in when the clicked one has none.
  const best =
    probed[0].entries.length > 0
      ? probed[0]
      : probed.reduce((a, b) => (b.entries.length > a.entries.length ? b : a));
  const entries = best.entries;
  if (entries.length === 0) {
    throw new Error(
      "Aucun transcript exploitable dans les pièces jointes de cet évènement (onglet Transcription introuvable).",
    );
  }

  // Key the meeting on the chosen DOC, not on the event: one event can carry
  // several sessions, and an event-keyed id makes the first (possibly wrong)
  // import permanent — every retry short-circuits on the idempotency guard.
  const meetingId = `meet-doc-${best.fileId}`;
  const existing = alreadyImported(meetingId);
  if (existing) return existing;

  const startedAtMs = eventInfo.startMs ?? Date.now();
  const lastEntryMs = entries[entries.length - 1]?.startMs ?? 0;
  const endedAtMs = eventInfo.endMs ?? startedAtMs + lastEntryMs;
  const durationMs = Math.max(0, endedAtMs - startedAtMs);

  // 2. Create the meeting row.
  const { meetingDate, placeholderTitle } = createMeetMeetingRow(meetingId, {
    startedAtMs,
    endedAtMs,
    durationMs,
  });

  // 3. One per-meeting speaker per distinct display name, each bound to a
  //    person by name (the Doc exposes only display names, no email).
  const speakerIdByName = new Map<string, string>();
  const ensureSpeaker = (name: string): string => {
    const cached = speakerIdByName.get(name);
    if (cached) return cached;
    const speakerId = `s${speakerIdByName.size}`;
    upsertSpeaker(meetingId, speakerId, name);
    const found = findPersonByDisplayName(name);
    const personId = found
      ? found.id
      : addToLibrary({
          displayName: name,
          embedding: null,
          sampleClipPath: null,
          email: null,
        }).id;
    setSpeakerMatch({
      meetingId,
      speakerId,
      voiceLibraryId: personId,
      matchConfidence: 1.0,
      needsReview: false,
      displayName: name,
    });
    speakerIdByName.set(name, speakerId);
    return speakerId;
  };

  // 4. Segments, in chronological order (entries are already in doc order).
  let segIdx = 0;
  for (let k = 0; k < entries.length; k++) {
    const e = entries[k];
    const speakerId = e.speaker ? ensureSpeaker(e.speaker) : null;
    const segStart = Math.max(0, e.startMs);
    const next = entries[k + 1];
    const segEnd = next ? Math.max(segStart, next.startMs) : segStart;
    insertTranscriptSegment({
      meeting_id: meetingId,
      segment_idx: segIdx,
      start_ms: segStart,
      end_ms: segEnd,
      speaker_id: speakerId,
      text: e.text,
    });
    segIdx += 1;
  }

  // 5. Link to the calendar event and set the title.
  linkAndSetTitle(meetingId, {
    explicitTitle: opts.title,
    fallbackTitle: eventInfo.title,
    meetingDate,
    placeholderTitle,
  });

  // Note generation now happens externally via the Claude Code handoff, not in
  // the app — Meet import only ingests the meeting + transcript (Gemini's own
  // summary is deliberately never used).
  return {
    meetingId,
    alreadyExisted: false,
    segments: segIdx,
    speakers: speakerIdByName.size,
    notesGenerated: false,
  };
}
