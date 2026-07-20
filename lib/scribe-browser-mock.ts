/**
 * Fixture transport for browser dev — the fallback used when the real main
 * process isn't reachable (i.e. `npm run dev:next` alone, no Electron). When
 * `npm run dev` is running, lib/scribe-dev-bridge.ts talks to the real thing
 * instead and none of this is used.
 *
 * Reads return fixtures, writes are no-ops that report success. Fixtures are
 * also how you design states that are a pain to reproduce for real: empty lists,
 * the KB soft gate, long titles, a recording in progress.
 *
 * Dev-only — the caller's NODE_ENV guard means bundlers drop this from the
 * packaged build. See lib/scribe-dev-bridge.ts for the install path.
 */

type Fixture = (...args: never[]) => unknown;

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/**
 * A transport keyed by API path ("llm.listKbTree"), matching the shape
 * lib/scribe-dev-bridge.ts expects.
 */
export function createMockTransport(): {
  invoke: (path: string, args: unknown[]) => Promise<unknown>;
  subscribe: () => () => void;
} {
  // A stable "now" so fixture timestamps don't drift between renders.
  const now = Date.now();

  const meeting = (
    id: string,
    title: string,
    agoMs: number,
    over: Partial<Record<string, unknown>> = {},
  ) => ({
    id,
    title,
    started_at_ms: now - agoMs,
    ended_at_ms: now - agoMs + 45 * 60_000,
    mic_wav_path: `/fake/${id}/mic.wav`,
    sys_wav_path: null,
    status: "diarized",
    duration_ms: 45 * 60_000,
    summary_json: null,
    folder_id: null,
    position: 0,
    pinned: 0,
    visibility: "company",
    kb_folder: null,
    pipeline_json: null,
    notes_template_id: null,
    bullets_json: null,
    scratchpad: null,
    source: "recording",
    ...over,
  });

  const MEETINGS = [
    meeting("m-1", "Weekly product sync", 2 * HOUR, { pinned: 1 }),
    meeting("m-2", "Design review — icon system", 26 * HOUR, {
      kb_folder: "Design",
    }),
    meeting("m-3", "1:1 — roadmap and priorities for the next quarter", 3 * DAY, {
      visibility: "personal",
    }),
    meeting("m-4", "Customer call — Acme", 5 * DAY, { source: "meet" }),
    meeting("m-5", "Recording in progress", 0, {
      status: "recording",
      ended_at_ms: null,
      duration_ms: null,
    }),
  ];

  const FOLDERS = [
    { id: "f-1", parent_id: null, name: "Design", position: 0, created_at_ms: now - 30 * DAY, auto_tag_id: null },
    { id: "f-2", parent_id: null, name: "Customers", position: 1, created_at_ms: now - 30 * DAY, auto_tag_id: null },
  ];

  const TRANSCRIPT = [
    [0, "sp-1", "Alright, let's start with the icon migration."],
    [7_000, "sp-2", "We moved the whole set over to Solar. Everything renders."],
    [15_000, "sp-1", "Any regressions on the smaller sizes?"],
    [21_000, null, "Not that I saw — the stroke weights match."],
    [28_000, "sp-2", "Good. I'll take the sidebar polish next."],
  ].map(([start, speaker, text], i) => ({
    meeting_id: "m-1",
    segment_idx: i,
    start_ms: start as number,
    end_ms: (start as number) + 6_000,
    speaker_id: speaker as string | null,
    text: text as string,
  }));

  const SPEAKERS = [
    { meeting_id: "m-1", speaker_id: "sp-1", display_name: "Alex", sample_clip_path: null, voice_library_id: "v-1", match_confidence: 0.91, needs_review: 0 },
    { meeting_id: "m-1", speaker_id: "sp-2", display_name: "Sam", sample_clip_path: null, voice_library_id: null, match_confidence: 0.42, needs_review: 1 },
  ];

  const event = (id: string, title: string, startMs: number, mins: number, over: Partial<Record<string, unknown>> = {}) => ({
    id,
    account_id: "acc-1",
    source_event_id: `src-${id}`,
    title,
    description: null,
    location: null,
    start_at_ms: startMs,
    end_at_ms: startMs + mins * 60_000,
    hangout_link: "https://meet.google.com/fake-abc-def",
    attendees_json: JSON.stringify([{ email: "alex@example.com" }, { email: "sam@example.com" }]),
    meeting_id: null,
    updated_at_ms: now - DAY,
    ...over,
  });

  const EVENTS = [
    event("e-1", "Weekly product sync", now - 2 * HOUR, 45, { meeting_id: "m-1" }),
    event("e-2", "Design review — icon system", now + 3 * HOUR, 60),
    event("e-3", "1:1", now + DAY, 30),
    event("e-4", "Sprint planning", now + 2 * DAY, 90, { hangout_link: null, location: "Room 4" }),
  ];

  const NOTE = {
    body: "## Summary\n\nThe team migrated the icon set to Solar and reviewed the result.\n\n## Decisions\n\n- Vendor the icons rather than depend on an icon package.\n- Keep the circled glyphs where Solar has no bare equivalent.",
    key_points: [
      "Icon set migrated to **Solar** — 79 icons vendored, no runtime dependency.",
      "Stroke weights verified across every size in use.",
      "Sidebar polish is the next piece of work.",
    ],
    action_items: [
      { text: "Polish the sidebar spacing", done: false, assignee: "Sam", priority: 2, due: null },
      { text: "Check icon weights at size-3", done: true, assignee: "Alex", priority: 1, due: null },
      { text: "Write up the migration notes", done: false, assignee: null, priority: 3, due: null },
    ],
    scratchpad: "Ideas: try the bold variant for active nav rows.",
  };

  const kbFile = (name: string, dir: string) => ({ name, path: `${dir}/${name}`, type: "file" as const });

  const person = (
    id: string,
    display_name: string,
    email: string | null,
    over: Partial<Record<string, unknown>> = {},
  ) => ({
    id,
    display_name,
    email,
    is_me: 0,
    dim: 192,
    sample_clip_path: null,
    n_meetings: 1,
    created_at_ms: now - 40 * DAY,
    updated_at_ms: now - DAY,
    last_heard_ms: now - DAY,
    last_meeting_id: "m-1",
    last_meeting_title: "Weekly product sync",
    ...over,
  });

  // Keyed "namespace.method" (or "method" for the few top-level ones). Anything
  // absent falls through to defaultFor() below.
  const FIXTURES: Record<string, Fixture> = {
    ping: () => ({ ok: true, at: now }),

    "meetings.list": () => MEETINGS,
    "meetings.getMeta": (id: string) => {
      const m = MEETINGS.find((x) => x.id === id) ?? MEETINGS[0];
      return {
        meeting: m,
        transcriptCount: m.id === "m-1" ? TRANSCRIPT.length : 0,
        speakers: m.id === "m-1" ? SPEAKERS : [],
        linkedEvent: null,
        note: m.id === "m-1" ? NOTE : null,
      };
    },
    "meetings.get": (id: string) => {
      const m = MEETINGS.find((x) => x.id === id) ?? MEETINGS[0];
      return {
        meeting: m,
        transcript: m.id === "m-1" ? TRANSCRIPT : [],
        speakers: m.id === "m-1" ? SPEAKERS : [],
        linkedEvent: null,
        note: m.id === "m-1" ? NOTE : null,
      };
    },
    "meetings.create": () => meeting(`m-${now}`, "New meeting", 0),

    "tree.list": () => ({ folders: FOLDERS, meetings: MEETINGS }),

    "llm.listKbTree": () => ({
      companyRoot: "/fake/kb/team",
      personalRoot: "/fake/kb/perso",
      company: [
        {
          name: "Design",
          path: "/fake/kb/team/Design",
          type: "dir" as const,
          children: [kbFile("Icon system.md", "/fake/kb/team/Design"), kbFile("Spacing.md", "/fake/kb/team/Design")],
        },
        kbFile("Weekly product sync-m1.md", "/fake/kb/team"),
        kbFile("README.md", "/fake/kb/team"),
      ],
      personal: [kbFile("Tasks.md", "/fake/kb/perso"), kbFile("Scratch.md", "/fake/kb/perso")],
    }),
    "llm.listKbEntries": () => ({
      company: [
        { kind: "meeting", title: "Weekly product sync", meetingId: "m-1" },
        { kind: "doc", title: "Icon system", path: "/fake/kb/team/Design/Icon system.md" },
      ],
      personal: [{ kind: "doc", title: "Tasks", path: "/fake/kb/perso/Tasks.md" }],
    }),
    "llm.readKbFile": () => ({
      path: "/fake/kb/team/Design/Icon system.md",
      name: "Icon system",
      content: "# Icon system\n\nSolar, linear variant. Vendored into `lib/solar-icons.ts`.\n",
      body: "# Icon system\n\nSolar, linear variant. Vendored into `lib/solar-icons.ts`.",
      frontMatter: {},
      breadcrumb: ["Design"],
    }),
    "llm.getHandoffVariant": () => "cli",
    "llm.getKbFolder": () => "/fake/kb",
    "llm.listKbSkillNames": () => ["symphonics"],
    // configured:true keeps the "choose a KB folder" soft gate out of the way.
    // Flip it to false to design the gated/first-run state.
    "llm.getCompanyKbStatus": () => ({
      configured: true,
      cloned: true,
      root: "/fake/kb",
      companyPath: "/fake/kb/team",
      branch: "main",
      ahead: 2,
      behind: 0,
      dirty: true,
      conflicted: [],
      lastPullMs: now - 20 * 60_000,
      lastError: null,
    }),

    "settings.getDisplayLanguage": () => "fr",
    "settings.getAiLanguage": () => "auto",
    "settings.getTranscriptionMode": () => "local",
    "settings.hasHfToken": () => true,
    "settings.getHfTokenMasked": () => "hf_••••••••••••1234",

    // Reads whose names don't start with get/list, so defaultFor() would hand
    // them the {ok:true} mutation default — a truthy object the UI then treats
    // as a real row. These must be pinned.
    "calendar.activeNow": () => null,
    "calendar.linkedEvent": () => null,
    "calendar.linkedMeetingIds": () => [],
    "calendar.linkCandidates": () => [],
    "voice.pendingReview": () => [],
    "search.meetings": () => [],
    "llm.recentKbCommits": () => [],

    "tasks.list": (id: string) => (id === "m-1" ? NOTE.action_items : []),
    "tasks.listAll": () =>
      NOTE.action_items.map((t, index) => ({
        ...t,
        meeting_id: "m-1",
        meeting_title: "Weekly product sync",
        meeting_started_at_ms: now - 2 * HOUR,
        index,
      })),
    "personalTasks.list": () => [
      { text: "Book the offsite room", done: false, assignee: null, priority: 2, due: null },
      { text: "Reply to the Acme thread", done: true, assignee: null, priority: 0, due: null },
    ],

    "voice.listPeople": () => [
      person("v-1", "Alex", "alex@example.com", { is_me: 1, n_meetings: 12, last_meeting_title: "Weekly product sync" }),
      person("v-2", "Sam", "sam@example.com", { n_meetings: 7, last_meeting_title: "Design review — icon system" }),
      person("v-3", "Jordan", null, { n_meetings: 2, last_meeting_title: "Customer call — Acme" }),
    ],
    "voice.listLibrary": () => [person("v-1", "Alex", "alex@example.com", { is_me: 1 })],
    "tags.list": () => [
      { id: "t-1", name: "product", color: "blue" },
      { id: "t-2", name: "design", color: "violet" },
    ],
    "calendar.listAccounts": () => [
      { id: "acc-1", email: "you@example.com", provider: "google", connected_at_ms: now - 60 * DAY },
    ],
    "calendar.hasCredentials": () => true,
    "calendar.listEvents": () => EVENTS,
    "calendar.listAttendees": () => [
      { email: "alex@example.com", name: "Alex", responseStatus: "accepted" },
      { email: "sam@example.com", name: "Sam", responseStatus: "tentative" },
    ],
    "templates.list": () => [
      { id: "tpl-1", name: "Standup", is_default: 1 },
      { id: "tpl-2", name: "Customer call", is_default: 0 },
    ],
    "whisperx.status": () => ({ installed: true, model: "large-v3-turbo" }),
    "mcp.getConfig": () => ({ allowWrites: false }),
  };

  /** Shape a return value from the method name when there's no fixture. */
  const defaultFor = (method: string): unknown => {
    if (/^(list|search|getAll)/.test(method)) return [];
    if (/^(has|is|can|should)/.test(method)) return false;
    if (/^(get|find|read|pick)/.test(method)) return null;
    return { ok: true };
  };

  return {
    invoke: (path, args) => {
      const fixture = FIXTURES[path];
      const method = path.split(".").pop() ?? "";
      return Promise.resolve(
        fixture ? fixture(...(args as never[])) : defaultFor(method),
      );
    },
    // Nothing ever fires, so unsubscribing is a no-op.
    subscribe: () => () => {},
  };
}
