import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { rm } from "node:fs/promises";
import { z } from "zod";
import {
  appendAudit,
  attachTagToMeeting,
  clearLinkForMeeting,
  deleteMeeting,
  deletePerson,
  deleteTag,
  detachTagFromMeeting,
  findOrCreateTag,
  getCalendarEvent,
  getLinkedEvent,
  getMeeting,
  getNoteForMeeting,
  getPerson,
  getPersonRow,
  getTag,
  linkCalendarEventToMeeting,
  listAllNoteActionItems,
  listAllTags,
  listCalendarEvents,
  listMeetingIdsForTag,
  listMeetings,
  listMeetingsForPerson,
  listSpeakers,
  listTagsForMeeting,
  listTranscript,
  listVoiceLibrary,
  markPersonAsMe,
  McpWritesDisabledError,
  readMcpAllowWrites,
  renamePerson,
  renameSpeaker,
  renameTag,
  resolveDbPath,
  resolveMediaDir,
  searchMeetings,
  setMeetingKbFolder,
  setMeetingPinned,
  setMeetingTitle,
  setMeetingVisibility,
  setPersonEmail,
  setStatus,
  setTagColor,
  transaction,
  updatePipeline,
  type MeetingRow,
  type SpeakerRow,
} from "./db.js";
import {
  applyDoneTransition,
  applyTaskPatch,
  createKbFolder,
  deleteMeetingNote,
  deriveStatus,
  getNoteContent,
  getPersonalTasks,
  kbFolderExists,
  listKbFolders,
  setNoteKeyPoints,
  setNoteScratchpad,
  setNoteSummary,
  updateNoteActionItems,
  updatePersonalTasks,
  writeMeetingNote,
  type NoteActionItem,
} from "./kb-notes.js";

const VERSION = "0.1.0";

// Badge stamped into pipeline.notes for summaries written by Claude through
// this MCP server, distinguishing them from the in-app "Process meeting"
// pass. Rendered verbatim as a chip in the meeting header (see
// components/scribe/meeting-header.tsx); mirrors the `· agent` suffix
// convention from electron/services/llm.ts.
const NOTES_BADGE = "Claude · MCP";

// --- Shaping helpers ------------------------------------------------------
//
// The DB rows include columns the LLM doesn't need (embeddings, internal
// paths, position fields). These helpers trim each shape to what's actually
// useful for note-generation conversations.

function trimMeeting(m: MeetingRow): Record<string, unknown> {
  const pipeline = m.pipeline_json ? safeJson(m.pipeline_json) : null;
  // File-native: a meeting "has a summary" when its Markdown note has a body.
  // The legacy DB columns (summary_json/bullets_json/scratchpad) are dormant —
  // note content is fetched via get_summary / get_meeting (key_points,
  // scratchpad) which read the .md file, not these rows.
  const note = getNoteForMeeting(m.id);
  return {
    id: m.id,
    title: m.title,
    started_at_ms: m.started_at_ms,
    ended_at_ms: m.ended_at_ms,
    duration_ms: m.duration_ms,
    status: m.status,
    pinned: m.pinned === 1,
    kb_folder: m.kb_folder,
    has_summary: !!note?.body,
    has_note: !!note,
    notes_template_id: m.notes_template_id,
    pipeline,
  };
}

function trimSpeaker(s: SpeakerRow): Record<string, unknown> {
  return {
    speaker_id: s.speaker_id,
    display_name: s.display_name,
    voice_library_id: s.voice_library_id,
    match_confidence: s.match_confidence,
    needs_review: s.needs_review === 1,
  };
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function ok(data: unknown) {
  return {
    content: [
      { type: "text" as const, text: JSON.stringify(data, null, 2) },
    ],
  };
}

function err(message: string) {
  return {
    isError: true,
    content: [{ type: "text" as const, text: message }],
  };
}

// --- Server ---------------------------------------------------------------

const server = new McpServer({ name: "scribe", version: VERSION });

server.registerTool(
  "list_meetings",
  {
    description:
      "List Scribe meetings, most recent first. Optionally filter by date range (epoch ms). Use this to find meetings before asking for transcripts or summaries.",
    inputSchema: {
      from_ms: z
        .number()
        .int()
        .optional()
        .describe("Inclusive lower bound on started_at_ms (epoch milliseconds)."),
      to_ms: z
        .number()
        .int()
        .optional()
        .describe("Exclusive upper bound on started_at_ms (epoch milliseconds)."),
      limit: z
        .number()
        .int()
        .min(1)
        .max(500)
        .optional()
        .describe("Max rows to return (default 100, max 500)."),
    },
  },
  async ({ from_ms, to_ms, limit }) => {
    const rows = listMeetings({
      fromMs: from_ms,
      toMs: to_ms,
      limit,
    });
    return ok(rows.map(trimMeeting));
  },
);

server.registerTool(
  "get_meeting",
  {
    description:
      "Get full metadata for one meeting: title, status, speakers, tags, the linked calendar event (if any), plus the note's key_points (the condensed TL;DR) and free-form scratchpad — both file-native, read from the meeting's Markdown note (not the DB). Does NOT include the transcript — call get_transcript when you need the words; the full summary body + action items live in get_summary / get_action_items.",
    inputSchema: {
      id: z.string().describe("Meeting id (UUID)."),
    },
  },
  async ({ id }) => {
    const m = getMeeting(id);
    if (!m) return err(`No meeting with id ${id}`);
    const speakers = listSpeakers(id).map(trimSpeaker);
    const tags = listTagsForMeeting(id).map((t) => ({
      id: t.id,
      name: t.name,
      auto: t.auto === 1,
    }));
    const linkedEvent = getLinkedEvent(id);
    const note = getNoteForMeeting(id);
    const content = getNoteContent(id);
    return ok({
      meeting: trimMeeting(m),
      speakers,
      tags,
      key_points: content?.key_points ?? [],
      scratchpad: content?.scratchpad ?? "",
      note_file: note ? { repo: note.repo, path: note.abs_path } : null,
      linked_event: linkedEvent
        ? {
            id: linkedEvent.id,
            title: linkedEvent.title,
            description: linkedEvent.description,
            location: linkedEvent.location,
            start_at_ms: linkedEvent.start_at_ms,
            end_at_ms: linkedEvent.end_at_ms,
            hangout_link: linkedEvent.hangout_link,
            attendees: safeJson(linkedEvent.attendees_json ?? "[]"),
          }
        : null,
    });
  },
);

server.registerTool(
  "get_transcript",
  {
    description:
      "Get the transcript of a meeting as time-stamped, speaker-labeled segments. Each segment has start_ms, end_ms, speaker (resolved display name), and text. Large meetings can be many segments — consider date range filtering on list_meetings first.",
    inputSchema: {
      id: z.string().describe("Meeting id."),
      format: z
        .enum(["segments", "plain"])
        .optional()
        .describe(
          "segments (default): array of {start_ms, end_ms, speaker, text}. plain: a single string with [mm:ss] Speaker: text lines.",
        ),
    },
  },
  async ({ id, format }) => {
    const m = getMeeting(id);
    if (!m) return err(`No meeting with id ${id}`);
    const segments = listTranscript(id);
    const speakers = new Map(
      listSpeakers(id).map((s) => [s.speaker_id, s.display_name]),
    );
    if (format === "plain") {
      const lines = segments.map((seg) => {
        const sec = Math.floor(seg.start_ms / 1000);
        const mm = String(Math.floor(sec / 60)).padStart(2, "0");
        const ss = String(sec % 60).padStart(2, "0");
        const label = seg.speaker_id
          ? (speakers.get(seg.speaker_id) ?? seg.speaker_id)
          : "Speaker";
        return `[${mm}:${ss}] ${label}: ${seg.text}`;
      });
      return ok({ meeting_id: id, plain: lines.join("\n") });
    }
    return ok({
      meeting_id: id,
      segments: segments.map((seg) => ({
        start_ms: seg.start_ms,
        end_ms: seg.end_ms,
        speaker: seg.speaker_id
          ? (speakers.get(seg.speaker_id) ?? seg.speaker_id)
          : null,
        speaker_id: seg.speaker_id,
        text: seg.text,
      })),
    });
  },
);

server.registerTool(
  "get_summary",
  {
    description:
      "Get a meeting's notes. When a file-native KB note exists (the Markdown file in company/ or private/ is the source of truth, incl. teammates' pulled edits), this returns { source: \"file\", repo, markdown, action_items, tags, participants } — `markdown` is the full GFM note body. Otherwise it returns the legacy structured summary: { source: \"db\", summary: { executive_summary, full_summary, sections, decisions } } (all prose fields are GFM markdown; topics/titles are plain text), or summary=null if unprocessed.",
    inputSchema: {
      id: z.string().describe("Meeting id."),
    },
  },
  async ({ id }) => {
    const m = getMeeting(id);
    if (!m) return err(`No meeting with id ${id}`);
    const note = getNoteForMeeting(id);
    if (note?.body) {
      return ok({
        meeting_id: id,
        source: "file",
        repo: note.repo,
        markdown: note.body,
        action_items: safeJson(note.action_items_json ?? "[]"),
        tags: safeJson(note.tags_json ?? "[]"),
        participants: safeJson(note.participants_json ?? "[]"),
      });
    }
    if (!m.summary_json) {
      return ok({ meeting_id: id, summary: null });
    }
    return ok({ meeting_id: id, source: "db", summary: safeJson(m.summary_json) });
  },
);

server.registerTool(
  "get_meetings",
  {
    description:
      "Bulk fetch metadata + notes for multiple meetings by id in a single call. Use this to compare or report on several meetings — e.g. after search_meetings returns 5 hits. Each entry has the same metadata shape as get_meeting plus a `summary` field with the same dual shape as get_summary: { source: \"file\", repo, markdown } when a file-native KB note exists (markdown is the full GFM note body), else { source: \"db\", summary: { executive_summary, full_summary, sections, decisions } } for pre-migration meetings (prose fields are GFM markdown), or null if unprocessed. Missing ids are returned with found=false rather than throwing.",
    inputSchema: {
      ids: z
        .array(z.string())
        .min(1)
        .max(50)
        .describe(
          "Meeting ids to fetch. Use one call instead of N round-trips of get_meeting.",
        ),
    },
  },
  async ({ ids }) => {
    const results = ids.map((id) => {
      const m = getMeeting(id);
      if (!m) return { id, found: false };
      const linked = getLinkedEvent(id);
      const note = getNoteForMeeting(id);
      return {
        id,
        found: true,
        meeting: trimMeeting(m),
        speakers: listSpeakers(id).map(trimSpeaker),
        tags: listTagsForMeeting(id).map((t) => ({
          id: t.id,
          name: t.name,
          auto: t.auto === 1,
        })),
        // File-native: prefer the Markdown note body; fall back to the legacy
        // structured summary only for meetings that predate the migration.
        summary: note?.body
          ? { source: "file", repo: note.repo, markdown: note.body }
          : m.summary_json
            ? { source: "db", summary: safeJson(m.summary_json) }
            : null,
        linked_event: linked
          ? {
              id: linked.id,
              title: linked.title,
              start_at_ms: linked.start_at_ms,
              end_at_ms: linked.end_at_ms,
              hangout_link: linked.hangout_link,
            }
          : null,
      };
    });
    return ok(results);
  },
);

server.registerTool(
  "get_action_items",
  {
    description:
      "Get action items (tasks) extracted from meetings. Defaults to all meetings; narrow with meeting_id, since_ms, or open_only. Each item includes its source meeting + the assignee's display name when known, plus kanban fields: status (todo|doing|done — coupled with done), tags, notes, completed_at (set automatically when done).",
    inputSchema: {
      meeting_id: z
        .string()
        .optional()
        .describe("Restrict to one meeting."),
      open_only: z
        .boolean()
        .optional()
        .describe("Only return items not marked done."),
      since_ms: z
        .number()
        .int()
        .optional()
        .describe(
          "Only items from meetings that started after this epoch-ms timestamp.",
        ),
      limit: z
        .number()
        .int()
        .min(1)
        .max(500)
        .optional()
        .describe("Max rows (default 200, max 500)."),
    },
  },
  async ({ meeting_id, open_only, since_ms, limit }) => {
    const rows = listAllNoteActionItems({
      meetingId: meeting_id,
      openOnly: open_only,
      sinceMs: since_ms,
      limit,
    });
    // Items are file-native: identified by (meeting_id, index) — pass those to
    // set_action_items_done / delete_action_items. `assignee` is a display name.
    // `status` is always the EFFECTIVE status (derived for legacy items);
    // `completed_at` is stamped/cleared automatically with done transitions.
    return ok(
      rows.map((r) => ({
        meeting_id: r.meeting_id,
        index: r.index,
        meeting_title: r.meeting_title,
        meeting_started_at_ms: r.meeting_started_at_ms,
        assignee: r.assignee,
        text: r.text,
        done: r.done,
        priority: r.priority,
        due: r.due,
        status: deriveStatus(r),
        tags: r.tags,
        notes: r.notes,
        completed_at: r.completed_at,
      })),
    );
  },
);

server.registerTool(
  "search_meetings",
  {
    description:
      "Full-text search across meeting transcripts. Returns meetings with a snippet showing where the query matched. Use this when the user references a meeting by topic rather than date/title.",
    inputSchema: {
      query: z
        .string()
        .min(1)
        .describe(
          "FTS5 query string. Supports phrase matching with double quotes, AND/OR/NOT, prefix with *.",
        ),
      from_ms: z.number().int().optional(),
      to_ms: z.number().int().optional(),
      limit: z.number().int().min(1).max(100).optional(),
    },
  },
  async ({ query, from_ms, to_ms, limit }) => {
    const hits = searchMeetings({
      query,
      fromMs: from_ms,
      toMs: to_ms,
      limit,
    });
    return ok(hits);
  },
);

server.registerTool(
  "list_people",
  {
    description:
      "List known people in Scribe's voice library — speakers that have been linked across meetings. Returns id, display name, and meeting count. Use this to discover who is in the user's regular orbit.",
    inputSchema: {},
  },
  async () => {
    const rows = listVoiceLibrary();
    return ok(
      rows.map((r) => ({
        id: r.id,
        display_name: r.display_name,
        email: r.email,
        is_me: r.is_me === 1,
        n_meetings: r.n_meetings,
        updated_at_ms: r.updated_at_ms,
      })),
    );
  },
);

server.registerTool(
  "get_person",
  {
    description:
      "Get details about one person from the voice library — name, total meetings, when they were last heard, and a list of recent meetings they appeared in.",
    inputSchema: {
      id: z.string().describe("voice_library row id."),
      meetings_limit: z
        .number()
        .int()
        .min(1)
        .max(100)
        .optional()
        .describe("How many recent meetings to include (default 20)."),
    },
  },
  async ({ id, meetings_limit }) => {
    const person = getPerson(id);
    if (!person) return err(`No person with id ${id}`);
    const meetings = listMeetingsForPerson(id, meetings_limit ?? 20);
    return ok({
      person: {
        id: person.id,
        display_name: person.display_name,
        email: person.email,
        is_me: person.is_me === 1,
        n_meetings: person.n_meetings,
        last_heard_ms: person.last_heard_ms,
        last_meeting: person.last_meeting_id
          ? {
              id: person.last_meeting_id,
              title: person.last_meeting_title,
            }
          : null,
      },
      meetings: meetings.map(trimMeeting),
    });
  },
);

// =========================================================================
// WRITE TOOLS (Phase 2)
// =========================================================================
//
// All write tools share the same pattern: check the gate, run the work,
// audit the call. The gate is re-read on every call so the user can flip
// `mcp_allow_writes` in Settings without restarting Claude Desktop.

type ToolResult = ReturnType<typeof ok>;

async function runWrite(
  tool: string,
  args: Record<string, unknown>,
  body: () => Record<string, unknown> | void,
): Promise<ToolResult> {
  if (!readMcpAllowWrites()) {
    appendAudit({ tool, args, status: "denied" });
    return err(new McpWritesDisabledError().message);
  }
  const t0 = Date.now();
  try {
    const result = body() ?? {};
    appendAudit({
      tool,
      args,
      status: "ok",
      durationMs: Date.now() - t0,
      result,
    });
    return ok({ tool, ...result });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    appendAudit({
      tool,
      args,
      status: "error",
      durationMs: Date.now() - t0,
      error: message,
    });
    return err(message);
  }
}

server.registerTool(
  "set_summary",
  {
    description:
      "Replace a meeting's AI-generated summary. Use this after rewriting notes with extra context (e.g. your domain-specific vocabulary). This is the terminal step of processing a meeting over MCP: it flips the meeting's status to `done` and stamps a \"Claude · MCP\" notes badge — the same end state the in-app Process meeting pass produces — so a meeting summarized this way no longer looks unprocessed (stuck at `diarized`). PROSE FIELDS ACCEPT MARKDOWN — full_summary, sections[].content, decisions[], and each executive_summary[].detail are rendered as GFM markdown in the Scribe UI (bold, italics, lists, links, inline code, tables). Keep executive_summary[].topic and sections[].title as plain text — they render as headings already. Do not wrap whole sections in code fences and do not invent your own h1/h2 headings (titles render as headings). The Scribe app will see the new summary on next reload — open meetings won't refresh live.",
    inputSchema: {
      meeting_id: z.string().describe("Meeting id."),
      executive_summary: z
        .array(
          z.object({
            topic: z.string().describe("3-8 word headline. PLAIN TEXT — no markdown."),
            detail: z
              .string()
              .describe(
                "One sentence with names/dates/numbers. May use inline markdown (bold for owners, italics, inline code).",
              ),
          }),
        )
        .min(1)
        .max(8),
      full_summary: z
        .string()
        .describe(
          "4-8 sentence prose overview of the meeting's arc. GFM markdown allowed — bold/italics/lists/links/inline code.",
        ),
      sections: z
        .array(
          z.object({
            title: z.string().describe("PLAIN TEXT — renders as a heading."),
            content: z
              .string()
              .describe(
                "2-6 sentences. GFM markdown allowed — bold/italics/lists/links/inline code/tables.",
              ),
          }),
        )
        .optional()
        .describe("Per-topic deep-dives. Recommended 3-8 entries."),
      decisions: z
        .array(
          z
            .string()
            .describe("One decision. May use inline markdown."),
        )
        .optional()
        .describe("Concrete decisions taken. Empty array if none."),
    },
  },
  async (args) => {
    const { meeting_id, executive_summary, full_summary, sections, decisions } =
      args;
    return runWrite(
      "set_summary",
      {
        meeting_id,
        n_exec: executive_summary.length,
        n_sections: sections?.length ?? 0,
        n_decisions: decisions?.length ?? 0,
      },
      () => {
        const m = getMeeting(meeting_id);
        if (!m) throw new Error(`No meeting with id ${meeting_id}`);
        // Mirror the in-app notes pipeline's finalization
        // (electron/services/llm.ts): write the summary, stamp the notes
        // badge, and flip to the terminal `done` state — atomically, so the
        // meeting never lands half-processed. notes_usage from any prior
        // in-app generation is cleared: the MCP path emits no token report,
        // and stale counts under a "Claude · MCP" badge would mislead.
        // Meeting metadata (badge + status) stays in the DB; the summary itself
        // is written straight to the .md (source of truth). Body rebuilt from
        // the new summary; clears user_edited like a forced regenerate.
        transaction(() => {
          updatePipeline(meeting_id, {
            notes: NOTES_BADGE,
            notes_usage: undefined,
          });
          setStatus(meeting_id, "done");
        });
        setNoteSummary(meeting_id, {
          executive_summary,
          full_summary,
          sections,
          decisions,
          generated_at_ms: Date.now(),
        });
        return {
          meeting_id,
          updated: true,
          status: "done",
          notes: NOTES_BADGE,
        };
      },
    );
  },
);

server.registerTool(
  "set_bullets",
  {
    description:
      'Replace a meeting\'s "key points" — the condensed bullet TL;DR shown in Scribe\'s Key points tab. Pass an array of short one-line bullets (4-8 is typical). Inline GFM markdown is allowed (bold, italics, inline code, links) but keep each entry to a single line with NO leading bullet character. An empty array clears the list. Key points are stored separately from the summary, so this does NOT touch executive_summary, full_summary, sections, or decisions — use set_summary for those. The Scribe app sees the change on next reload.',
    inputSchema: {
      meeting_id: z.string().describe("Meeting id."),
      bullets: z
        .array(z.string())
        .max(20)
        .describe(
          "Key-point bullets, each one short line, no leading '•'. Empty array clears the list.",
        ),
    },
  },
  async ({ meeting_id, bullets }) => {
    return runWrite("set_bullets", { meeting_id, n: bullets.length }, () => {
      const m = getMeeting(meeting_id);
      if (!m) throw new Error(`No meeting with id ${meeting_id}`);
      // Write the key points straight to the note front-matter (body preserved).
      setNoteKeyPoints(meeting_id, bullets);
      return { meeting_id, count: bullets.length };
    });
  },
);

server.registerTool(
  "set_scratchpad",
  {
    description:
      "Replace a meeting's free-form scratch pad — a user-owned canvas shown in Scribe's Scratch pad tab. Plain markdown text, NOT generated by the notes pipeline. Pass the full new contents; an empty string clears it. This overwrites the whole pad, so if you mean to append, call get_meeting first to read the current scratchpad and send the combined text. The Scribe app sees the change on next reload.",
    inputSchema: {
      meeting_id: z.string().describe("Meeting id."),
      text: z
        .string()
        .describe(
          "Full new scratch pad contents (markdown). Empty string clears it.",
        ),
    },
  },
  async ({ meeting_id, text }) => {
    return runWrite("set_scratchpad", { meeting_id, length: text.length }, () => {
      const m = getMeeting(meeting_id);
      if (!m) throw new Error(`No meeting with id ${meeting_id}`);
      setNoteScratchpad(meeting_id, text);
      return { meeting_id, length: text.length };
    });
  },
);

server.registerTool(
  "set_meeting_title",
  {
    description:
      "Rename a meeting. Useful for replacing auto-generated titles like \"Untitled meeting\" with something meaningful derived from the transcript.",
    inputSchema: {
      meeting_id: z.string(),
      title: z.string().min(1).max(200),
    },
  },
  async ({ meeting_id, title }) => {
    return runWrite("set_meeting_title", { meeting_id, title }, () => {
      const m = getMeeting(meeting_id);
      if (!m) throw new Error(`No meeting with id ${meeting_id}`);
      setMeetingTitle(meeting_id, title);
      // Title is in the front-matter AND the filename slug — this renames the
      // .md file and drops the old one (body preserved).
      writeMeetingNote(meeting_id, { rebuildBody: false });
      return { meeting_id, title };
    });
  },
);

server.registerTool(
  "add_action_items",
  {
    description:
      "Add one or many tasks to a meeting in a single atomic call. `text` is the short title; put any longer description in `notes`. Each item's assignee_speaker_id (if set) must match a speaker of the meeting; null = unassigned. The whole batch rolls back on any error — no partial inserts.",
    inputSchema: {
      meeting_id: z.string(),
      items: z
        .array(
          z.object({
            text: z.string().min(1).max(500).describe("Short title."),
            assignee_speaker_id: z
              .string()
              .nullable()
              .optional()
              .describe(
                "speaker_id from this meeting (get it via get_meeting). Null/omit = unassigned.",
              ),
            notes: z
              .string()
              .max(4000)
              .optional()
              .describe("Longer description, shown under the title."),
            priority: z.number().int().min(0).max(3).optional(),
            due_at_ms: z.number().int().nullable().optional(),
            status: z
              .enum(["todo", "doing", "done"])
              .optional()
              .describe("Kanban column; omit for a plain todo."),
            tags: z.array(z.string().min(1).max(60)).max(20).optional(),
          }),
        )
        .min(1)
        .max(100)
        .describe(
          "Pass an array even for a single item: [{text: '...'}]. Use one call for everything — do not loop.",
        ),
    },
  },
  async ({ meeting_id, items }) => {
    return runWrite(
      "add_action_items",
      { meeting_id, count: items.length },
      () => {
        const m = getMeeting(meeting_id);
        if (!m) throw new Error(`No meeting with id ${meeting_id}`);
        // File action items store an assignee NAME, not a speaker FK — resolve
        // any speaker id to its display name.
        const nameBySpeaker = new Map(
          listSpeakers(meeting_id).map((s) => [s.speaker_id, s.display_name]),
        );
        updateNoteActionItems(meeting_id, (existing) => [
          ...existing,
          // Bare literal (same key order as the app's tasks:add) then
          // applyTaskPatch for the optional fields — exactly what the app does
          // on create-then-edit, so both writers emit identical YAML.
          ...items.map((it) => {
            const item: NoteActionItem = {
              text: it.text,
              done: false,
              assignee: it.assignee_speaker_id
                ? (nameBySpeaker.get(it.assignee_speaker_id) ?? null)
                : null,
              priority: it.priority ?? 0,
              due: it.due_at_ms
                ? new Date(it.due_at_ms).toISOString().slice(0, 10)
                : null,
            };
            applyTaskPatch(item, {
              status: it.status,
              tags: it.tags,
              notes: it.notes,
            });
            return item;
          }),
        ]);
        return { meeting_id, count: items.length };
      },
    );
  },
);

server.registerTool(
  "set_action_items_done",
  {
    description:
      "Mark a meeting's action items done / not done. Action items are file-native and identified POSITIONALLY by their 0-based `index` in the meeting's list (from get_action_items). Pass the meeting_id and an array of { index, done }. done=true also sets status:done and stamps completed_at; done=false resets status to todo and clears completed_at. Rolls back on any error.",
    inputSchema: {
      meeting_id: z.string().describe("Meeting the action items belong to."),
      updates: z
        .array(
          z.object({
            index: z
              .number()
              .int()
              .describe("0-based position in the meeting's action_items."),
            done: z.boolean(),
          }),
        )
        .min(1)
        .max(200),
    },
  },
  async ({ meeting_id, updates }) => {
    return runWrite(
      "set_action_items_done",
      { meeting_id, count: updates.length },
      () => {
        if (!getMeeting(meeting_id))
          throw new Error(`No meeting with id ${meeting_id}`);
        updateNoteActionItems(meeting_id, (items) => {
          for (const u of updates) {
            if (items[u.index])
              applyDoneTransition(items[u.index], { done: u.done });
          }
          return items;
        });
        return { meeting_id, count: updates.length };
      },
    );
  },
);

server.registerTool(
  "delete_action_items",
  {
    description:
      "Permanently delete a meeting's action items by their 0-based `index` (from get_action_items). Pass meeting_id + indices. No undo — prefer set_action_items_done with done=true when in doubt. NOTE: indices shift after a delete, so delete in one call (handled correctly) rather than across calls.",
    inputSchema: {
      meeting_id: z.string().describe("Meeting the action items belong to."),
      indices: z
        .array(z.number().int())
        .min(1)
        .max(200)
        .describe("0-based positions in the meeting's action_items to delete."),
    },
  },
  async ({ meeting_id, indices }) => {
    return runWrite(
      "delete_action_items",
      { meeting_id, count: indices.length },
      () => {
        if (!getMeeting(meeting_id))
          throw new Error(`No meeting with id ${meeting_id}`);
        const drop = new Set(indices);
        updateNoteActionItems(meeting_id, (items) =>
          items.filter((_, i) => !drop.has(i)),
        );
        return { meeting_id, count: indices.length };
      },
    );
  },
);

server.registerTool(
  "tag_meeting",
  {
    description:
      "Attach one or many tags to a meeting in a single atomic call. Tags that don't exist are created (color = null, user recolors in the app). Tag names are matched case-insensitively. Idempotent: re-tagging is a no-op.",
    inputSchema: {
      meeting_id: z.string(),
      tag_names: z
        .array(z.string().min(1).max(60))
        .min(1)
        .max(20)
        .describe(
          "Tag names without leading #. Pass an array even for a single tag: ['foo']. Use one call for everything.",
        ),
    },
  },
  async ({ meeting_id, tag_names }) => {
    return runWrite(
      "tag_meeting",
      { meeting_id, count: tag_names.length },
      () => {
        const m = getMeeting(meeting_id);
        if (!m) throw new Error(`No meeting with id ${meeting_id}`);
        const tags = transaction(() =>
          tag_names.map((name) => {
            const tag = findOrCreateTag(name);
            attachTagToMeeting(meeting_id, tag.id);
            return { id: tag.id, name: tag.name };
          }),
        );
        // Reflect the tags in the note's front-matter.
        writeMeetingNote(meeting_id, { rebuildBody: false });
        return { meeting_id, tags };
      },
    );
  },
);

server.registerTool(
  "untag_meeting",
  {
    description:
      "Detach one or many tags from a meeting in a single atomic call. The tags themselves are kept (other meetings keep their reference).",
    inputSchema: {
      meeting_id: z.string(),
      tag_ids: z.array(z.string()).min(1).max(20),
    },
  },
  async ({ meeting_id, tag_ids }) => {
    return runWrite(
      "untag_meeting",
      { meeting_id, count: tag_ids.length },
      () => {
        transaction(() => {
          for (const tid of tag_ids) {
            detachTagFromMeeting(meeting_id, tid);
          }
        });
        // Reflect the removed tags in the note's front-matter.
        writeMeetingNote(meeting_id, { rebuildBody: false });
        return { meeting_id, tag_ids, detached: true };
      },
    );
  },
);

server.registerTool(
  "rename_speakers",
  {
    description:
      "Rename one or many speakers across meetings in a single atomic call. Each rename is scoped to a single meeting (use the voice library in the app to propagate cross-meeting).",
    inputSchema: {
      renames: z
        .array(
          z.object({
            meeting_id: z.string(),
            speaker_id: z
              .string()
              .describe("Raw speaker_id, e.g. SPEAKER_00."),
            display_name: z.string().min(1).max(80),
          }),
        )
        .min(1)
        .max(50),
    },
  },
  async ({ renames }) => {
    return runWrite("rename_speakers", { count: renames.length }, () => {
      transaction(() => {
        for (const r of renames) {
          const m = getMeeting(r.meeting_id);
          if (!m) throw new Error(`No meeting with id ${r.meeting_id}`);
          renameSpeaker({
            meetingId: r.meeting_id,
            speakerId: r.speaker_id,
            displayName: r.display_name,
          });
        }
      });
      // Participants (+ action-item assignees) are derived from speaker names —
      // re-materialize each touched meeting's note.
      for (const id of new Set(renames.map((r) => r.meeting_id))) {
        writeMeetingNote(id, { rebuildBody: false });
      }
      return { count: renames.length, renames };
    });
  },
);

// =========================================================================
// EXTENDED DATA TOOLS (Phase 3)
// =========================================================================
//
// Coverage parity with the app's DATA actions. Everything here is a pure
// SQLite read/write — live-service actions (recording, transcription, notes
// generation, calendar OAuth/sync, voice-similarity matching) and
// app-configuration backed by settings.json (LLM providers + secrets, notes
// templates, languages) are intentionally NOT exposed: a DB-direct process
// can't reach the running app's services, and mirroring settings.json risks
// racing the app's own writes.

// --- Reads ----------------------------------------------------------------

server.registerTool(
  "list_personal_tasks",
  {
    description:
      "List the user's standalone personal to-dos — the global task list NOT tied to any meeting (Scribe's Personal tasks view). File-native: items live in `<perso>/Tasks.md`. Returns 0-based `index` (identity for update/delete), text, done, due (YYYY-MM-DD), priority, plus kanban fields: status (todo|doing|done — coupled with done), tags, notes, completed_at (set automatically when done). For meeting action items use get_action_items instead.",
    inputSchema: {
      open_only: z
        .boolean()
        .optional()
        .describe("Only return items not marked done."),
    },
  },
  async ({ open_only }) => {
    return ok(
      getPersonalTasks()
        .map((it, index) => ({
          index,
          text: it.text,
          done: !!it.done,
          due: it.due ?? null,
          priority: it.priority ?? 0,
          status: deriveStatus(it),
          tags: Array.isArray(it.tags) ? it.tags : [],
          notes: it.notes ?? null,
          completed_at: it.completed_at ?? null,
        }))
        .filter((r) => (open_only ? !r.done : true)),
    );
  },
);

server.registerTool(
  "list_tags",
  {
    description:
      "List every tag in the workspace with how many meetings carry each. Use this to discover existing tags before tag_meeting (reuse names instead of creating near-duplicates), or to manage tags with update_tag / delete_tags.",
    inputSchema: {},
  },
  async () => {
    const rows = listAllTags();
    return ok(
      rows.map((t) => ({
        id: t.id,
        name: t.name,
        color: t.color,
        auto: t.auto === 1,
        n_meetings: t.n_meetings,
      })),
    );
  },
);

server.registerTool(
  "list_calendar_events",
  {
    description:
      "List synced calendar events overlapping a time window (epoch ms). Each event has title, time range, location, hangout link, attendees, and the linked meeting id (if any). Use this to find an event to attach via link_calendar_event. Read-only over already-synced data — connecting accounts and pulling fresh events happens in the Scribe app.",
    inputSchema: {
      from_ms: z.number().int().describe("Window start (epoch ms)."),
      to_ms: z.number().int().describe("Window end (epoch ms)."),
    },
  },
  async ({ from_ms, to_ms }) => {
    const rows = listCalendarEvents(from_ms, to_ms);
    return ok(
      rows.map((e) => ({
        id: e.id,
        title: e.title,
        start_at_ms: e.start_at_ms,
        end_at_ms: e.end_at_ms,
        location: e.location,
        hangout_link: e.hangout_link,
        attendees: safeJson(e.attendees_json ?? "[]"),
        linked_meeting_id: e.meeting_id,
      })),
    );
  },
);

server.registerTool(
  "list_folders",
  {
    description:
      'List every KB folder a meeting can be filed into. Returns { section: "company" | "personal", path } where `path` is relative to that section root (e.g. "07 - Meetings/Daily") and is exactly the value move_meeting and create_folder use. The implicit loose location (null folder = top of a section) is not listed.',
    inputSchema: {},
  },
  async () => {
    return ok(listKbFolders());
  },
);

// --- Personal tasks -------------------------------------------------------
// Deliberately NO archive tool here: physically moving aged done tasks to
// Tasks-archive.md is an explicit in-app action only (KB rule: no unattended
// writes from automation).

server.registerTool(
  "add_personal_tasks",
  {
    description:
      "Add one or many standalone personal to-dos (not tied to a meeting) in a single atomic call. `text` is the short title; put any longer description in `notes`. Each item also takes an optional due date (epoch ms), priority (0-3), kanban status and tags. For meeting-scoped action items use add_action_items instead.",
    inputSchema: {
      items: z
        .array(
          z.object({
            text: z.string().min(1).max(500).describe("Short title."),
            due_at_ms: z.number().int().nullable().optional(),
            priority: z.number().int().min(0).max(3).optional(),
            status: z
              .enum(["todo", "doing", "done"])
              .optional()
              .describe("Kanban column; omit for a plain todo."),
            notes: z
              .string()
              .max(4000)
              .optional()
              .describe("Longer description, shown under the title."),
            tags: z.array(z.string().min(1).max(60)).max(20).optional(),
          }),
        )
        .min(1)
        .max(100),
    },
  },
  async ({ items }) => {
    return runWrite("add_personal_tasks", { count: items.length }, () => {
      updatePersonalTasks((cur) => [
        ...cur,
        // Same creation literal (and key order) as the app's
        // personalTasks:create — keep both writers aligned.
        ...items.map((it) => {
          const item: NoteActionItem = {
            text: it.text,
            done: false,
            due: it.due_at_ms
              ? new Date(it.due_at_ms).toISOString().slice(0, 10)
              : null,
            priority: it.priority ?? 0,
          };
          applyTaskPatch(item, {
            status: it.status && it.status !== "todo" ? it.status : undefined,
            tags: it.tags,
            notes: it.notes,
          });
          return item;
        }),
      ]);
      return { count: items.length };
    });
  },
);

server.registerTool(
  "update_personal_tasks",
  {
    description:
      "Update one or many personal to-dos (file-native, identified by 0-based `index` from list_personal_tasks) in a single atomic call. For each item set any of: done, status (todo|doing|done — coupled with done, completed_at is stamped/cleared automatically), text, priority (0-3), due_at_ms (epoch ms, null clears → stored as YYYY-MM-DD), tags ([] clears), notes (empty string clears). Omitted fields are left unchanged. Rolls back on any error.",
    inputSchema: {
      updates: z
        .array(
          z.object({
            index: z
              .number()
              .int()
              .describe("0-based position from list_personal_tasks."),
            done: z.boolean().optional(),
            status: z
              .enum(["todo", "doing", "done"])
              .optional()
              .describe("Kanban column. Wins over `done` if both are given."),
            text: z.string().min(1).max(500).optional(),
            priority: z.number().int().min(0).max(3).optional(),
            due_at_ms: z.number().int().nullable().optional(),
            tags: z
              .array(z.string().min(1).max(60))
              .max(20)
              .optional()
              .describe("Full replacement list; [] clears."),
            notes: z
              .string()
              .max(4000)
              .optional()
              .describe("Longer description; empty string clears."),
          }),
        )
        .min(1)
        .max(200),
    },
  },
  async ({ updates }) => {
    return runWrite("update_personal_tasks", { count: updates.length }, () => {
      updatePersonalTasks((items) => {
        for (const u of updates) {
          const it = items[u.index];
          if (!it) continue;
          applyTaskPatch(it, {
            text: u.text,
            done: u.done,
            status: u.status,
            priority: u.priority,
            dueAtMs: u.due_at_ms,
            tags: u.tags,
            notes: u.notes,
          });
        }
        return items;
      });
      return { count: updates.length };
    });
  },
);

server.registerTool(
  "delete_personal_tasks",
  {
    description:
      "Permanently delete one or many personal to-dos (file-native, identified by 0-based `index` from list_personal_tasks) in a single atomic call. No undo. Rolls back on any error.",
    inputSchema: {
      indices: z
        .array(z.number().int())
        .min(1)
        .max(200)
        .describe("0-based positions from list_personal_tasks."),
    },
  },
  async ({ indices }) => {
    return runWrite("delete_personal_tasks", { count: indices.length }, () => {
      const drop = new Set(indices);
      updatePersonalTasks((items) => items.filter((_, i) => !drop.has(i)));
      return { count: indices.length, deleted: indices };
    });
  },
);

// --- Action item rich fields ----------------------------------------------

server.registerTool(
  "update_action_items",
  {
    description:
      "Update fields of a meeting's action items (file-native, identified by 0-based `index` from get_action_items). For each item set any of: text, done, status (todo|doing|done — coupled with done: setting either keeps both consistent, completed_at is stamped/cleared automatically and cannot be set directly), priority (0=none, 1=low, 2=medium, 3=high), due_at_ms (epoch ms, null clears → stored as YYYY-MM-DD), assignee (display NAME, or null to unassign), tags ([] clears), notes (empty string clears). Omitted fields are unchanged. Rolls back on any error.",
    inputSchema: {
      meeting_id: z.string().describe("Meeting the action items belong to."),
      updates: z
        .array(
          z.object({
            index: z
              .number()
              .int()
              .describe("0-based position in the meeting's action_items."),
            text: z.string().min(1).max(500).optional(),
            done: z.boolean().optional(),
            status: z
              .enum(["todo", "doing", "done"])
              .optional()
              .describe("Kanban column. Wins over `done` if both are given."),
            priority: z.number().int().min(0).max(3).optional(),
            due_at_ms: z.number().int().nullable().optional(),
            assignee: z.string().nullable().optional(),
            tags: z
              .array(z.string().min(1).max(60))
              .max(20)
              .optional()
              .describe("Full replacement list; [] clears."),
            notes: z
              .string()
              .max(4000)
              .optional()
              .describe("Longer description; empty string clears."),
          }),
        )
        .min(1)
        .max(200),
    },
  },
  async ({ meeting_id, updates }) => {
    return runWrite(
      "update_action_items",
      { meeting_id, count: updates.length },
      () => {
        if (!getMeeting(meeting_id))
          throw new Error(`No meeting with id ${meeting_id}`);
        updateNoteActionItems(meeting_id, (items) => {
          for (const u of updates) {
            const it = items[u.index];
            if (!it) continue;
            applyTaskPatch(it, {
              text: u.text,
              done: u.done,
              status: u.status,
              priority: u.priority,
              dueAtMs: u.due_at_ms,
              assignee: u.assignee,
              tags: u.tags,
              notes: u.notes,
            });
          }
          return items;
        });
        return { meeting_id, count: updates.length };
      },
    );
  },
);

// --- Tags (global) --------------------------------------------------------

server.registerTool(
  "create_tags",
  {
    description:
      "Create one or many standalone tags (not yet attached to any meeting) in a single atomic call. Existing tags with the same name (case-insensitive) are returned as-is — creation is idempotent. Optionally set a color (hex like #6b7280). To attach tags to a meeting use tag_meeting.",
    inputSchema: {
      tags: z
        .array(
          z.object({
            name: z.string().min(1).max(60),
            color: z.string().max(32).nullable().optional(),
          }),
        )
        .min(1)
        .max(50),
    },
  },
  async ({ tags }) => {
    return runWrite("create_tags", { count: tags.length }, () => {
      const created = transaction(() =>
        tags.map((t) => {
          const tag = findOrCreateTag(t.name);
          if (t.color !== undefined && t.color !== null) {
            setTagColor(tag.id, t.color);
          }
          return { id: tag.id, name: tag.name, color: t.color ?? tag.color };
        }),
      );
      return { count: created.length, tags: created };
    });
  },
);

server.registerTool(
  "update_tag",
  {
    description:
      "Rename a tag and/or change its color, globally (affects every meeting carrying it). Pass name and/or color; omitted fields are unchanged; color null clears it. Renaming to a name that already exists fails — tag names are unique.",
    inputSchema: {
      tag_id: z.string(),
      name: z.string().min(1).max(60).optional(),
      color: z.string().max(32).nullable().optional(),
    },
  },
  async ({ tag_id, name, color }) => {
    return runWrite("update_tag", { tag_id }, () => {
      const existing = getTag(tag_id);
      if (!existing) throw new Error(`No tag with id ${tag_id}`);
      if (name !== undefined) renameTag(tag_id, name);
      if (color !== undefined) setTagColor(tag_id, color);
      // A rename changes the derived `tags` front-matter on every meeting that
      // carries it — re-materialize them. (Color isn't in the note files.)
      if (name !== undefined) {
        for (const mid of listMeetingIdsForTag(tag_id)) {
          writeMeetingNote(mid, { rebuildBody: false });
        }
      }
      return { tag_id, name: name ?? existing.name };
    });
  },
);

server.registerTool(
  "delete_tags",
  {
    description:
      "Permanently delete one or many tags in a single atomic call. Each tag is removed from every meeting that carried it (the meetings themselves are untouched). No undo. Rolls back on any error.",
    inputSchema: {
      tag_ids: z.array(z.string()).min(1).max(50),
    },
  },
  async ({ tag_ids }) => {
    return runWrite("delete_tags", { count: tag_ids.length }, () => {
      const affected = new Set<string>();
      transaction(() => {
        for (const id of tag_ids) {
          const existing = getTag(id);
          if (!existing) throw new Error(`No tag with id ${id}`);
          // Capture carriers BEFORE the cascade drops the meeting_tags rows.
          for (const mid of listMeetingIdsForTag(id)) affected.add(mid);
          deleteTag(id);
        }
      });
      // Re-materialize each note that lost the tag from its front-matter.
      for (const id of affected) writeMeetingNote(id, { rebuildBody: false });
      return { count: tag_ids.length, deleted: tag_ids };
    });
  },
);

// --- People / voice library -----------------------------------------------

server.registerTool(
  "update_person",
  {
    description:
      "Update a person in the voice library — the cross-meeting identity, distinct from the per-meeting speaker labels set by rename_speakers. Set display_name and/or email; omitted fields unchanged; email null clears it. A rename here propagates everywhere that person is recognized.",
    inputSchema: {
      person_id: z.string().describe("voice_library id (from list_people)."),
      display_name: z.string().min(1).max(80).optional(),
      email: z.string().max(200).nullable().optional(),
    },
  },
  async ({ person_id, display_name, email }) => {
    return runWrite("update_person", { person_id }, () => {
      const existing = getPersonRow(person_id);
      if (!existing) throw new Error(`No person with id ${person_id}`);
      if (display_name !== undefined) renamePerson(person_id, display_name);
      if (email !== undefined) setPersonEmail(person_id, email);
      return { person_id };
    });
  },
);

server.registerTool(
  "delete_person",
  {
    description:
      "Delete a person from the voice library. Their voice fingerprints are removed and any speakers linked to them become unlinked — the meetings and transcripts are untouched. No undo. Does not delete meetings.",
    inputSchema: {
      person_id: z.string(),
    },
  },
  async ({ person_id }) => {
    return runWrite("delete_person", { person_id }, () => {
      const existing = getPersonRow(person_id);
      if (!existing) throw new Error(`No person with id ${person_id}`);
      deletePerson(person_id);
      return { person_id, deleted: true };
    });
  },
);

server.registerTool(
  "set_me",
  {
    description:
      'Mark which person in the voice library represents the app user ("you"), clearing any previous one — or pass null to clear the flag entirely. Exactly one person can be "you". This is the identity Scribe uses to recognize you across meetings.',
    inputSchema: {
      person_id: z
        .string()
        .nullable()
        .describe("voice_library id to mark as you, or null to clear."),
    },
  },
  async ({ person_id }) => {
    return runWrite("set_me", { person_id }, () => {
      if (person_id) {
        const existing = getPersonRow(person_id);
        if (!existing) throw new Error(`No person with id ${person_id}`);
      }
      markPersonAsMe(person_id);
      return { person_id };
    });
  },
);

// --- Calendar links -------------------------------------------------------

server.registerTool(
  "link_calendar_event",
  {
    description:
      "Link a synced calendar event to a meeting (to attach the right attendee list and title). Find event ids with list_calendar_events. A meeting holds at most one event, so this replaces any existing link on that meeting.",
    inputSchema: {
      meeting_id: z.string(),
      event_id: z
        .string()
        .describe("Calendar event id from list_calendar_events."),
    },
  },
  async ({ meeting_id, event_id }) => {
    return runWrite("link_calendar_event", { meeting_id, event_id }, () => {
      const m = getMeeting(meeting_id);
      if (!m) throw new Error(`No meeting with id ${meeting_id}`);
      const ev = getCalendarEvent(event_id);
      if (!ev) throw new Error(`No calendar event with id ${event_id}`);
      linkCalendarEventToMeeting(event_id, meeting_id);
      // Reflect the linked event in the note's front-matter.
      writeMeetingNote(meeting_id, { rebuildBody: false });
      return { meeting_id, event_id };
    });
  },
);

server.registerTool(
  "unlink_calendar_event",
  {
    description:
      "Remove the calendar-event link from a meeting. The event itself is kept; only the association is cleared.",
    inputSchema: {
      meeting_id: z.string(),
    },
  },
  async ({ meeting_id }) => {
    return runWrite("unlink_calendar_event", { meeting_id }, () => {
      clearLinkForMeeting(meeting_id);
      // Drop the calendar_event from the note's front-matter.
      writeMeetingNote(meeting_id, { rebuildBody: false });
      return { meeting_id, unlinked: true };
    });
  },
);

// --- Folders + meeting organization ---------------------------------------

server.registerTool(
  "create_folder",
  {
    description:
      'Create a KB folder on disk. `section` picks the KB section — "company" (default) or "personal"; `parent` is an existing folder path to nest under (relative to the section root; null/omit = top level); `name` is the new folder. Returns { section, path } for use with move_meeting.',
    inputSchema: {
      name: z.string().min(1).max(120),
      parent: z
        .string()
        .nullable()
        .optional()
        .describe(
          "Existing parent folder path (relative to the section root), or null for the top level.",
        ),
      section: z
        .enum(["company", "personal"])
        .optional()
        .describe('KB section — "company" (default) or "personal".'),
    },
  },
  async ({ name, parent, section }) => {
    return runWrite("create_folder", { name }, () => {
      const sec = section ?? "company";
      if (parent && !kbFolderExists(sec, parent)) {
        throw new Error(`No "${sec}" folder at path "${parent}".`);
      }
      const folder = createKbFolder(sec, parent ?? null, name);
      return { folder };
    });
  },
);

// rename_folder / delete_folder are intentionally NOT exposed over MCP: they
// can only be done safely as whole-directory filesystem ops (moving the docs
// AND every meeting note inside, re-stamping the index before any read), which
// belongs in the app's tested KB file manager. Folder rename/delete lives there.

server.registerTool(
  "move_meeting",
  {
    description:
      'File a meeting\'s note into a KB folder so it appears there in the app sidebar. `folder` is a path relative to the meeting\'s section root (from list_folders, e.g. "07 - Meetings/Daily"), or null to make it loose (top of its section). The .md is physically relocated and the index re-stamped; the meeting stays in its current section (use set_meeting_visibility to move company↔personal).',
    inputSchema: {
      meeting_id: z.string(),
      folder: z
        .string()
        .nullable()
        .describe(
          "Destination folder path relative to the section root, or null for loose/top-level.",
        ),
    },
  },
  async ({ meeting_id, folder }) => {
    return runWrite("move_meeting", { meeting_id, folder }, () => {
      const m = getMeeting(meeting_id);
      if (!m) throw new Error(`No meeting with id ${meeting_id}`);
      const section = m.visibility === "company" ? "company" : "personal";
      const dest = folder && folder.trim() ? folder.trim() : null;
      if (dest && !kbFolderExists(section, dest)) {
        throw new Error(
          `No "${section}" folder at path "${dest}". Call list_folders to see valid paths, or create_folder first.`,
        );
      }
      setMeetingKbFolder(meeting_id, dest);
      // Relocate the .md to the new folder + re-stamp the kb_notes index (and
      // delete the old copy). Mirrors the app's setFolder → materializeMeeting,
      // which is what makes the move actually show up in the sidebar.
      writeMeetingNote(meeting_id, { rebuildBody: false });
      return { meeting_id, folder: dest };
    });
  },
);

server.registerTool(
  "set_meeting_pinned",
  {
    description:
      "Pin or unpin a meeting. Pinned meetings sort to the top of the sidebar, above folders.",
    inputSchema: {
      meeting_id: z.string(),
      pinned: z.boolean(),
    },
  },
  async ({ meeting_id, pinned }) => {
    return runWrite("set_meeting_pinned", { meeting_id, pinned }, () => {
      const m = getMeeting(meeting_id);
      if (!m) throw new Error(`No meeting with id ${meeting_id}`);
      setMeetingPinned(meeting_id, pinned);
      return { meeting_id, pinned };
    });
  },
);

server.registerTool(
  "set_meeting_visibility",
  {
    description:
      'Set whether a meeting\'s notes are shared with the company ("company" → the note file lives in the shared KB repo, visible to everyone with repo access) or kept private ("personal" → local only, never pushed). DESTRUCTIVE FILE MOVE: changing this immediately moves the note .md file between the company/ and personal repos (the old copy is deleted) — confirm with the user before flipping a meeting\'s visibility. Existing meetings default to personal.',
    inputSchema: {
      meeting_id: z.string(),
      visibility: z.enum(["company", "personal"]),
    },
  },
  async ({ meeting_id, visibility }) => {
    return runWrite(
      "set_meeting_visibility",
      { meeting_id, visibility },
      () => {
        const m = getMeeting(meeting_id);
        if (!m) throw new Error(`No meeting with id ${meeting_id}`);
        setMeetingVisibility(meeting_id, visibility);
        // Move the note file between repos (company/ ↔ personal) + drop the
        // stale copy. The MCP owns this now — no app reconcile needed.
        writeMeetingNote(meeting_id, { rebuildBody: false });
        return { meeting_id, visibility };
      },
    );
  },
);

// --- Meeting deletion ------------------------------------------------------

server.registerTool(
  "delete_meeting",
  {
    description:
      "Permanently delete a meeting: its transcript, speakers, action items, tags, recorded audio files, AND its file-native note (.md) are all removed, and any calendar link is cleared. THIS CANNOT BE UNDONE and deletes files on disk — confirm with the user first. Does not touch the voice library.",
    inputSchema: {
      meeting_id: z.string(),
    },
  },
  async ({ meeting_id }) => {
    return runWrite("delete_meeting", { meeting_id }, () => {
      const m = getMeeting(meeting_id);
      if (!m) throw new Error(`No meeting with id ${meeting_id}`);
      // Remove the file-native note + index row BEFORE the DB delete, while the
      // index row still points at the .md file.
      deleteMeetingNote(meeting_id);
      deleteMeeting(meeting_id);
      // Best-effort removal of the on-disk audio dir, mirroring
      // electron/ipc/meetings.ts. Fire-and-forget: a failed unlink must not
      // fail the DB delete that already committed.
      const dir = resolveMediaDir(meeting_id);
      void rm(dir, { recursive: true, force: true }).catch(() => undefined);
      return { meeting_id, deleted: true };
    });
  },
);

// --- Connect --------------------------------------------------------------

async function main() {
  // Surface the resolved DB path on stderr — Claude Desktop displays this
  // in its MCP debug log if the user opens it. Stdout is reserved for JSON-RPC.
  process.stderr.write(
    `[scribe-mcp] version ${VERSION}, db: ${resolveDbPath()}\n`,
  );
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  process.stderr.write(
    `[scribe-mcp] fatal: ${err instanceof Error ? err.stack ?? err.message : String(err)}\n`,
  );
  process.exit(1);
});
