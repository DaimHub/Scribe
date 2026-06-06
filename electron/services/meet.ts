// Google Meet REST API v2 client. Read-only: lists past conference records and
// pulls their transcripts / participants. Reuses the Google OAuth tokens that
// the calendar integration already persists (getGoogleAccessToken in
// calendar.ts) — no separate auth.
//
// Reference: https://developers.google.com/workspace/meet/api/reference/rest/v2
// Requires the OAuth scope https://www.googleapis.com/auth/meetings.space.readonly
// (added to OAUTH_SCOPES in calendar.ts — existing accounts must reconnect once
// to pick it up, as incremental authorization is not implemented).

import { getGoogleAccessToken } from "./calendar.js";

const MEET_BASE = "https://meet.googleapis.com/v2";

export interface MeetConferenceRecord {
  /** Resource name, format "conferenceRecords/{conferenceRecord}". */
  name: string;
  startTime?: string;
  endTime?: string;
  expireTime?: string;
  /** Resource name of the meeting space, format "spaces/{space}". */
  space?: string;
}

export type MeetTranscriptState =
  | "STATE_UNSPECIFIED"
  | "STARTED"
  | "ENDED"
  | "FILE_GENERATED";

export interface MeetTranscript {
  /** "conferenceRecords/{cr}/transcripts/{transcript}". */
  name: string;
  state?: MeetTranscriptState;
  startTime?: string;
  endTime?: string;
  docsDestination?: { document?: string; exportUri?: string };
}

export interface MeetTranscriptEntry {
  name: string;
  /** Resource name of the participant who spoke (not a name/email). */
  participant: string;
  text: string;
  languageCode?: string;
  startTime?: string;
  endTime?: string;
}

export interface MeetParticipant {
  /** "conferenceRecords/{cr}/participants/{participant}". */
  name: string;
  /** A signed-in Google user. `user` is an opaque People API id (NOT an
   *  email); `displayName` is the only human-readable identity surfaced. */
  signedinUser?: { user?: string; displayName?: string };
  anonymousUser?: { displayName?: string };
  phoneUser?: { displayName?: string };
  earliestStartTime?: string;
  latestEndTime?: string;
}

async function meetGet<T>(
  accountId: string,
  path: string,
  params?: Record<string, string | number | undefined>,
): Promise<T> {
  const token = await getGoogleAccessToken(accountId);
  const url = new URL(`${MEET_BASE}/${path}`);
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null) url.searchParams.set(k, String(v));
    }
  }
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(
      `Meet API ${path} failed: ${res.status} ${res.statusText} ${body.slice(0, 300)}`,
    );
  }
  return (await res.json()) as T;
}

/** Best human-readable name for a participant, regardless of sign-in kind. */
export function participantDisplayName(p: MeetParticipant): string {
  return (
    p.signedinUser?.displayName ||
    p.anonymousUser?.displayName ||
    p.phoneUser?.displayName ||
    "Participant"
  );
}

export async function getConferenceRecord(
  accountId: string,
  conferenceName: string,
): Promise<MeetConferenceRecord> {
  return meetGet<MeetConferenceRecord>(accountId, conferenceName);
}

/** List recent conference records the account participated in, newest first. */
export async function listConferenceRecords(
  accountId: string,
  opts: {
    fromMs?: number;
    toMs?: number;
    pageSize?: number;
    maxRecords?: number;
  } = {},
): Promise<MeetConferenceRecord[]> {
  const filters: string[] = [];
  if (opts.fromMs)
    filters.push(`start_time>="${new Date(opts.fromMs).toISOString()}"`);
  if (opts.toMs)
    filters.push(`start_time<="${new Date(opts.toMs).toISOString()}"`);
  const filter = filters.length ? filters.join(" AND ") : undefined;
  const max = opts.maxRecords ?? 50;
  const out: MeetConferenceRecord[] = [];
  let pageToken: string | undefined;
  do {
    const page = await meetGet<{
      conferenceRecords?: MeetConferenceRecord[];
      nextPageToken?: string;
    }>(accountId, "conferenceRecords", {
      pageSize: opts.pageSize ?? 25,
      pageToken,
      filter,
    });
    out.push(...(page.conferenceRecords ?? []));
    pageToken = page.nextPageToken;
  } while (pageToken && out.length < max);
  return out.slice(0, max);
}

/** Find conference records for a given meeting code (e.g. "abc-defg-hij"),
 *  newest first. Paginated: a recurring meeting reuses one code for every
 *  occurrence, so a single 25-row page can hide recent occurrences (including
 *  today's) behind older ones — which would make the time-nearest match in
 *  importMeetByMeetingCode silently resolve to the wrong day. */
export async function findConferencesByMeetingCode(
  accountId: string,
  meetingCode: string,
  opts: { maxRecords?: number } = {},
): Promise<MeetConferenceRecord[]> {
  const max = opts.maxRecords ?? 50;
  const out: MeetConferenceRecord[] = [];
  let pageToken: string | undefined;
  do {
    const page = await meetGet<{
      conferenceRecords?: MeetConferenceRecord[];
      nextPageToken?: string;
    }>(accountId, "conferenceRecords", {
      filter: `space.meeting_code = "${meetingCode}"`,
      pageSize: 25,
      pageToken,
    });
    out.push(...(page.conferenceRecords ?? []));
    pageToken = page.nextPageToken;
  } while (pageToken && out.length < max);
  return out.slice(0, max);
}

export async function listTranscripts(
  accountId: string,
  conferenceName: string,
): Promise<MeetTranscript[]> {
  const out: MeetTranscript[] = [];
  let pageToken: string | undefined;
  do {
    const page = await meetGet<{
      transcripts?: MeetTranscript[];
      nextPageToken?: string;
    }>(accountId, `${conferenceName}/transcripts`, { pageSize: 10, pageToken });
    out.push(...(page.transcripts ?? []));
    pageToken = page.nextPageToken;
  } while (pageToken);
  return out;
}

export async function listTranscriptEntries(
  accountId: string,
  transcriptName: string,
): Promise<MeetTranscriptEntry[]> {
  const out: MeetTranscriptEntry[] = [];
  let pageToken: string | undefined;
  do {
    const page = await meetGet<{
      transcriptEntries?: MeetTranscriptEntry[];
      nextPageToken?: string;
    }>(accountId, `${transcriptName}/entries`, { pageSize: 100, pageToken });
    out.push(...(page.transcriptEntries ?? []));
    pageToken = page.nextPageToken;
  } while (pageToken);
  return out;
}

export async function listParticipants(
  accountId: string,
  conferenceName: string,
): Promise<MeetParticipant[]> {
  const out: MeetParticipant[] = [];
  let pageToken: string | undefined;
  do {
    const page = await meetGet<{
      participants?: MeetParticipant[];
      nextPageToken?: string;
    }>(accountId, `${conferenceName}/participants`, {
      pageSize: 100,
      pageToken,
    });
    out.push(...(page.participants ?? []));
    pageToken = page.nextPageToken;
  } while (pageToken);
  return out;
}

/** Parse a Meet meeting code from a hangout link like
 *  "https://meet.google.com/abc-defg-hij". Returns null if not a Meet URL. */
export function meetingCodeFromUrl(
  url: string | null | undefined,
): string | null {
  if (!url) return null;
  const m = url.match(/meet\.google\.com\/([a-z]+-[a-z]+-[a-z]+)/i);
  return m ? m[1] : null;
}
