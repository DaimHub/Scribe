export type AudioChannel = "mic" | "system";

export type ScreenAccessStatus =
  | "not-determined"
  | "granted"
  | "denied"
  | "restricted"
  | "unknown";

export type DisplayLanguage = "en" | "fr" | "es" | "de";
export type AiLanguage = "auto" | "en" | "fr" | "es" | "de";
/** Active LLM provider. "claude-code-handoff" ("Claude copy") doesn't generate
 *  in-app — the renderer opens the copy-command dialog instead. */
export type LlmProvider =
  | "bundled"
  | "ollama"
  | "openai"
  | "anthropic"
  | "claude-code"
  | "claude-code-handoff";
/** Default transcription source the top-bar selector drives. */
export type TranscriptionMode = "local" | "online";

export type MeetingStatus =
  | "recording"
  | "recorded"
  | "transcribing"
  | "transcribed"
  | "diarized"
  | "done"
  | "error";

export interface MeetingRow {
  id: string;
  title: string;
  started_at_ms: number;
  ended_at_ms: number | null;
  mic_wav_path: string | null;
  sys_wav_path: string | null;
  status: MeetingStatus;
  duration_ms: number | null;
  summary_json: string | null;
  folder_id: string | null;
  position: number;
  pinned: 0 | 1;
  /** "company" → note synced to the shared git repo; "personal" → local only. */
  visibility: "company" | "personal";
  /** Relative path (within the meeting's repo) of the KB folder its note is
   *  filed under; null = loose (rendered at the section root). */
  kb_folder: string | null;
  pipeline_json: string | null;
  notes_template_id: string | null;
  /** Condensed "key points": JSON array of bullet strings (inline markdown
   *  allowed). Produced by the notes LLM pass; null = not generated. */
  bullets_json: string | null;
  /** Free-form user scratch pad (markdown text). User-owned. */
  scratchpad: string | null;
  /** How the meeting entered Scribe: "recording" (local audio + WhisperX) or
   *  "meet" (imported from a Google Meet transcript; no local audio). */
  source: "recording" | "meet";
}

export interface Pipeline {
  transcribe?: string;
  align?: string;
  diarize?: string;
  notes?: string;
  notes_template_id?: string;
  notes_template_name?: string;
  notes_usage?: {
    cost_usd?: number;
    model?: string;
    session_id?: string;
    input_tokens?: number;
    output_tokens?: number;
    cache_creation_input_tokens?: number;
    cache_read_input_tokens?: number;
    duration_ms?: number;
    num_turns?: number;
    billing_kind?: "subscription" | "metered";
    tools_used?: Array<{ name: string; target?: string }>;
    calls?: Array<{
      input_tokens?: number;
      output_tokens?: number;
      cache_creation_input_tokens?: number;
      cache_read_input_tokens?: number;
      tools_used?: Array<{ name: string; target?: string }>;
    }>;
  };
}

export interface NotesTemplate {
  id: string;
  name: string;
  instructions: string;
  /** True for the shipped templates (builtin:*). Builtins cannot be
   *  deleted but their instructions can be overridden and reset. */
  builtin: boolean;
}

export interface FolderRow {
  id: string;
  parent_id: string | null;
  name: string;
  position: number;
  created_at_ms: number;
  auto_tag_id: string | null;
}

export interface TreeSnapshot {
  folders: FolderRow[];
  meetings: MeetingRow[];
}

export type TreeItemKind = "folder" | "meeting";

/** A knowledge-base entry for the sidebar browser: a meeting note or a
 *  reference doc, within the company or private section. */
export interface KbEntry {
  kind: "meeting" | "doc";
  title: string;
  /** Set for kind="meeting" — selects that meeting. */
  meetingId?: string;
  /** Set for kind="doc" — absolute path, opened in the OS editor. */
  path?: string;
}

/** A node in the KB file tree (folders + Markdown files) for the Git view's
 *  arborescence browser. */
export interface KbTreeNode {
  name: string;
  /** Absolute path — opened in the OS editor on click (files only). */
  path: string;
  type: "file" | "dir";
  /** Present (possibly empty) for type="dir". */
  children?: KbTreeNode[];
}

/** A KB Markdown file read for in-app viewing/editing. */
export interface KbFile {
  /** Absolute path on disk. */
  path: string;
  /** File name without the .md extension. */
  name: string;
  /** Raw file content incl. YAML front-matter — what the editor edits. */
  content: string;
  /** Markdown body with the front-matter stripped — what we render. */
  body: string;
  /** Parsed front-matter (shown as properties); {} when there is none. */
  frontMatter: Record<string, unknown>;
  /** Folder segments from the KB root to the file's parent (breadcrumb). */
  breadcrumb: string[];
}

/** Status of the git-backed company knowledge base (see electron/services/kb-git.ts). */
export interface CompanyKbStatus {
  /** Whether a company repo URL is configured. */
  configured: boolean;
  /** Whether the configured company folder is a git repo (read-only). */
  cloned: boolean;
  /** KB root the notes agent reads (contains company/ + private/). */
  root: string;
  /** User-managed company KB folder path (or null). */
  companyPath: string | null;
  branch: string | null;
  /** Local commits not yet pushed. */
  ahead: number;
  /** Remote commits not yet pulled. */
  behind: number;
  /** Uncommitted local changes in company/. */
  dirty: boolean;
  /** Paths with unresolved merge conflicts (empty when clean). */
  conflicted: string[];
  lastPullMs: number | null;
  lastError: string | null;
}

/** An uncommitted change in the company repo, for the source-control panel. */
export interface KbChange {
  /** Path relative to the company repo root (forward slashes). */
  path: string;
  /** Absolute path on disk. */
  absPath: string;
  status:
    | "modified"
    | "added"
    | "deleted"
    | "renamed"
    | "untracked"
    | "conflicted";
  /** Whether the change is staged in the index. */
  staged: boolean;
}

/** Diff of one changed file for the review pane. */
export interface KbDiff {
  /** Untracked file → `text` is its full content (render as all-added). */
  untracked: boolean;
  /** Unified diff vs HEAD (tracked) or the full content (untracked). */
  text: string;
}

/** Result of a guard-railed git write (commit/push/pull). */
export interface KbWriteResult {
  ok: boolean;
  /** Stable code: "not-a-repo" | "no-files" | "no-message" | "conflict" | "git". */
  error?: string;
  /** Detail for error="git". */
  message?: string;
  /** For pull: files left with merge conflicts. */
  conflicted?: string[];
}

export interface MoveTarget {
  itemId: string;
  kind: TreeItemKind;
  newParentId: string | null;
  newPosition?: number;
}

export interface ExecutiveBullet {
  topic: string;
  detail: string;
}

export interface SummarySection {
  title: string;
  content: string;
}

export interface MeetingSummary {
  executive_summary: ExecutiveBullet[];
  full_summary: string;
  sections?: SummarySection[];
  decisions: string[];
  generated_at_ms: number;
}

export interface TranscriptRow {
  meeting_id: string;
  segment_idx: number;
  start_ms: number;
  end_ms: number;
  speaker_id: string | null;
  text: string;
}

export interface SpeakerRow {
  meeting_id: string;
  speaker_id: string;
  display_name: string;
  sample_clip_path: string | null;
  voice_library_id: string | null;
  match_confidence: number | null;
  needs_review: 0 | 1;
}

export interface VoiceLibraryRow {
  id: string;
  display_name: string;
  email: string | null;
  /** 1 for the single person representing the app user ("you"), else 0. */
  is_me: 0 | 1;
  dim: number;
  sample_clip_path: string | null;
  n_meetings: number;
  created_at_ms: number;
  updated_at_ms: number;
}

export interface VoiceLibraryPerson extends VoiceLibraryRow {
  last_heard_ms: number | null;
  last_meeting_id: string | null;
  last_meeting_title: string | null;
}

export interface VoicePostProcessSummary {
  meetingId: string;
  autoLinked: Array<{
    speakerId: string;
    displayName: string;
    confidence: number;
  }>;
  needsReviewCount: number;
  totalSpeakers: number;
}

export interface PendingReviewSpeaker {
  meeting_id: string;
  speaker_id: string;
  display_name: string;
  sample_clip_path: string | null;
  match_confidence: number | null;
  voice_library_id: string | null;
  email: string | null;
  candidates: Array<{
    library_id: string;
    display_name: string;
    similarity: number;
  }>;
}

export interface TaskRow {
  id: number;
  meeting_id: string;
  assignee_speaker_id: string | null;
  text: string;
  done: 0 | 1;
  /** 0 = none, 1 = low, 2 = medium, 3 = high. */
  priority: number;
  due_at_ms: number | null;
  created_at_ms: number;
}

export interface AggregatedTaskRow extends TaskRow {
  meeting_title: string;
  meeting_started_at_ms: number;
  assignee_name: string | null;
  assignee_library_id: string | null;
}

export interface PersonalTaskRow {
  id: number;
  text: string;
  done: 0 | 1;
  due_at_ms: number | null;
  created_at_ms: number;
}

export interface TagRow {
  id: string;
  name: string;
  color: string | null;
  auto: 0 | 1;
  created_at_ms: number;
}

export interface MeetingSearchHit {
  meeting_id: string;
  title: string;
  matched_in: "title" | "transcript" | "tag" | "summary";
  snippet: string | null;
}

export interface CalendarAccountPublic {
  id: string;
  email: string;
  provider: "google";
  connected_at_ms: number;
}

export interface MeetConferenceSummary {
  /** "conferenceRecords/{id}" — pass back to scribe.meet.import. */
  name: string;
  startTime: string | null;
  endTime: string | null;
  hasTranscript: boolean;
  /** A Scribe meeting for this conference already exists. */
  alreadyImported: boolean;
}

export type ClaudeHandoffVariant = "cli" | "desktop";

/** A copy-paste command that runs a meeting's note generation in the user's
 *  own interactive Claude Code (better, more consistent than the embedded
 *  headless agent). */
export interface ClaudeHandoffResult {
  variant: ClaudeHandoffVariant;
  /** Full payload to copy: a `cd … && claude "…"` one-liner for "cli", or the
   *  bare prompt for "desktop". */
  command: string;
  /** The inner instruction, shown as a preview regardless of variant. */
  prompt: string;
  meetingTitle: string;
  kbPath: string | null;
}

export interface MeetImportResult {
  meetingId: string;
  alreadyExisted: boolean;
  segments: number;
  speakers: number;
  notesGenerated: boolean;
}

export interface MeetDocAttachment {
  fileId: string;
  title: string;
  mimeType: string;
  /** The attachment title looks like a transcript (vs. a notes/summary doc). */
  looksLikeTranscript: boolean;
}

export interface CalendarEventRow {
  id: string;
  account_id: string;
  source_event_id: string;
  title: string;
  description: string | null;
  location: string | null;
  start_at_ms: number;
  end_at_ms: number;
  hangout_link: string | null;
  attendees_json: string | null;
  meeting_id: string | null;
  updated_at_ms: number;
}

export interface MeetingAttendee {
  email: string;
  name: string;
  responseStatus: string | null;
  self: boolean;
  /** speaker_id in this meeting already tagged with this attendee's name. */
  assignedTo: string | null;
  /** voice_library entry id that matches this attendee's name. */
  libraryId: string | null;
}

export interface MeetingDetail {
  meeting: MeetingRow;
  transcript: TranscriptRow[];
  speakers: SpeakerRow[];
  tasks: TaskRow[];
  linkedEvent?: CalendarEventRow | null;
  /** File-native note content — the canonical source for the summary
   *  (Markdown body) and key points. Null when the meeting has no note file
   *  yet (the views fall back to meeting.summary_json / bullets_json). */
  note?: { body: string; key_points: string[] } | null;
}

export interface MeetingResult {
  meetingId: string;
  micWavPath: string | null;
  sysWavPath: string | null;
  durationMs: number;
  startedAtMs: number;
  endedAtMs: number;
}

export interface RecordingStateSnapshot {
  kind: "idle" | "starting" | "recording" | "stopping";
  meetingId?: string;
  startedAt?: number;
  title?: string;
  levels?: { mic: number; system: number };
}

export interface NotificationPayload {
  event: CalendarEventRow;
  minutesUntilStart: number;
}

export interface ScribeAPI {
  ping(): Promise<{ ok: boolean; at: number }>;
  audio: {
    startMeeting(opts?: {
      visibility?: "company" | "personal";
      kbFolder?: string | null;
    }): Promise<{ meetingId: string; dir: string }>;
    stopMeeting(meetingId: string): Promise<MeetingResult>;
    sendFrames(
      meetingId: string,
      channel: AudioChannel,
      sampleRate: number,
      samples: ArrayBuffer,
    ): void;
    getScreenAccessStatus(): Promise<ScreenAccessStatus>;
    openScreenSettings(): Promise<void>;
  };
  meetings: {
    list(): Promise<MeetingRow[]>;
    get(id: string): Promise<MeetingDetail | null>;
    setTitle(id: string, title: string): Promise<MeetingRow | null>;
    setStatus(id: string, status: MeetingStatus): Promise<MeetingRow | null>;
    setScratchpad(id: string, text: string): Promise<{ ok: boolean }>;
    setVisibility(
      id: string,
      visibility: "company" | "personal",
    ): Promise<{ ok: boolean }>;
    /** File a meeting note under a KB folder (relative path within its section
     *  repo; null = loose at the section root). Relocates the .md and updates
     *  visibility + kb_folder. Used by sidebar drag-to-move of meeting notes. */
    setFolder(
      id: string,
      visibility: "company" | "personal",
      kbFolder: string | null,
    ): Promise<{ ok: boolean }>;
    /** Git commit history of the meeting's note file (most recent first).
     *  Empty when the meeting has no file-native note yet. */
    getNoteHistory(
      id: string,
    ): Promise<
      Array<{
        hash: string;
        date_ms: number;
        author: string;
        message: string;
      }>
    >;
    /** Save a user edit of the note's Markdown body (file-native notes only).
     *  Flags the note user_edited so resync won't overwrite it. */
    setNoteBody(id: string, body: string): Promise<{ ok: boolean }>;
    delete(id: string): Promise<{ ok: boolean }>;
    setPinned(id: string, pinned: boolean): Promise<{ ok: boolean }>;
  };
  tree: {
    list(): Promise<TreeSnapshot>;
    move(target: MoveTarget): Promise<{ ok: boolean }>;
    onInvalidated(cb: () => void): () => void;
  };
  folders: {
    create(opts: { name: string; parentId: string | null }): Promise<FolderRow>;
    rename(id: string, name: string): Promise<{ ok: boolean }>;
    delete(id: string): Promise<{ ok: boolean }>;
    setAutoTag(folderId: string, tagId: string | null): Promise<{ ok: boolean }>;
  };
  whisperx: {
    isInstalled(): Promise<boolean>;
    install(): Promise<{ ok: true }>;
    selftest(): Promise<
      { ok: true; versions: Record<string, string> } | { ok: false; error: string }
    >;
    onInstallProgress(
      cb: (payload: { stage: string; line?: string }) => void,
    ): () => void;
  };
  settings: {
    hasHfToken(): Promise<boolean>;
    setHfToken(token: string): Promise<{ ok: boolean }>;
    getHfTokenMasked(): Promise<string | null>;
    clearHfToken(): Promise<{ ok: boolean }>;
    getDisplayLanguage(): Promise<DisplayLanguage>;
    setDisplayLanguage(lang: DisplayLanguage): Promise<{ ok: boolean }>;
    getAiLanguage(): Promise<AiLanguage>;
    setAiLanguage(lang: AiLanguage): Promise<{ ok: boolean }>;
    getTranscriptionMode(): Promise<TranscriptionMode>;
    setTranscriptionMode(mode: TranscriptionMode): Promise<{ ok: boolean }>;
  };
  speakers: {
    rename(
      meetingId: string,
      speakerId: string,
      displayName: string,
    ): Promise<{ ok: boolean }>;
  };
  voice: {
    listLibrary(): Promise<VoiceLibraryRow[]>;
    listPeople(): Promise<VoiceLibraryPerson[]>;
    onPostProcess(
      cb: (payload: VoicePostProcessSummary) => void,
    ): () => void;
    onLibraryChanged(cb: () => void): () => void;
    renameLibraryEntry(
      id: string,
      displayName: string,
    ): Promise<{ ok: boolean }>;
    deleteLibraryEntry(id: string): Promise<{ ok: boolean }>;
    setLibraryEmail(
      id: string,
      email: string | null,
    ): Promise<{ ok: boolean }>;
    /** Mark a person as "you" (null clears). One person max. */
    setMe(id: string | null): Promise<{ ok: boolean }>;
    pendingReview(
      meetingId: string,
      includeReviewed?: boolean,
    ): Promise<PendingReviewSpeaker[]>;
    assignToLibrary(
      meetingId: string,
      speakerId: string,
      libraryId: string,
      displayName: string,
      email?: string | null,
    ): Promise<{ ok: boolean }>;
    createFromSpeaker(
      meetingId: string,
      speakerId: string,
      displayName: string,
      email?: string | null,
    ): Promise<{ ok: boolean; libraryId: string | null }>;
    dismissReview(
      meetingId: string,
      speakerId: string,
    ): Promise<{ ok: boolean }>;
    readSampleClip(filePath: string): Promise<Uint8Array>;
  };
  tasks: {
    list(meetingId: string): Promise<TaskRow[]>;
    setDone(taskId: number, done: boolean): Promise<{ ok: boolean }>;
    listAll(): Promise<AggregatedTaskRow[]>;
    add(
      meetingId: string,
      text: string,
      assigneeSpeakerId: string | null,
    ): Promise<TaskRow>;
    duplicate(taskId: number): Promise<TaskRow | null>;
    delete(taskId: number): Promise<{ ok: boolean }>;
    setPriority(taskId: number, priority: number): Promise<{ ok: boolean }>;
    setDueDate(
      taskId: number,
      dueAtMs: number | null,
    ): Promise<{ ok: boolean }>;
    setAssignee(
      taskId: number,
      speakerId: string | null,
    ): Promise<{ ok: boolean }>;
    updateText(taskId: number, text: string): Promise<{ ok: boolean }>;
  };
  personalTasks: {
    list(): Promise<PersonalTaskRow[]>;
    create(opts: { text: string; dueAtMs: number | null }): Promise<PersonalTaskRow>;
    setDone(id: number, done: boolean): Promise<{ ok: boolean }>;
    update(
      id: number,
      text: string,
      dueAtMs: number | null,
    ): Promise<{ ok: boolean }>;
    delete(id: number): Promise<{ ok: boolean }>;
  };
  tags: {
    listAll(): Promise<TagRow[]>;
    listForMeeting(meetingId: string): Promise<TagRow[]>;
    listMeetingPairs(): Promise<Array<{ meeting_id: string; tag_id: string }>>;
    attach(meetingId: string, name: string): Promise<TagRow>;
    create(name: string): Promise<TagRow>;
    detach(meetingId: string, tagId: string): Promise<{ ok: boolean }>;
    rename(id: string, name: string): Promise<{ ok: boolean }>;
    delete(id: string): Promise<{ ok: boolean }>;
  };
  search: {
    meetings(query: string): Promise<MeetingSearchHit[]>;
  };
  calendar: {
    listAccounts(): Promise<CalendarAccountPublic[]>;
    connectGoogle(): Promise<CalendarAccountPublic>;
    disconnect(id: string): Promise<{ ok: boolean }>;
    sync(
      accountId: string,
      fromMs: number,
      toMs: number,
    ): Promise<{ count: number }>;
    listEvents(fromMs: number, toMs: number): Promise<CalendarEventRow[]>;
    hasCredentials(): Promise<boolean>;
    setCredentials(
      clientId: string,
      clientSecret: string,
    ): Promise<{ ok: boolean }>;
    getCredentialsMasked(): Promise<
      { clientIdMasked: string; hasSecret: boolean } | null
    >;
    clearCredentials(): Promise<{ ok: boolean }>;
    autoLink(
      meetingId: string,
      renameIfAuto: boolean,
    ): Promise<{
      linked: boolean;
      event: CalendarEventRow | null;
      confidence: number;
      reason: string | null;
      titleRenamed: boolean;
    }>;
    linkEvent(eventId: string, meetingId: string): Promise<{ ok: boolean }>;
    unlinkMeeting(meetingId: string): Promise<{ ok: boolean }>;
    linkedEvent(meetingId: string): Promise<CalendarEventRow | null>;
    linkCandidates(
      meetingId: string,
    ): Promise<
      Array<{
        event: CalendarEventRow;
        confidence: number;
        reason: string;
        overlapMs: number;
        titleScore: number;
      }>
    >;
    linkedMeetingIds(): Promise<string[]>;
    activeNow(): Promise<CalendarEventRow | null>;
    listAttendees(meetingId: string): Promise<MeetingAttendee[]>;
  };
  meet: {
    listConferences(opts?: {
      accountId?: string;
      fromMs?: number;
      toMs?: number;
    }): Promise<{ accountId: string; conferences: MeetConferenceSummary[] }>;
    import(opts: {
      conferenceName: string;
      accountId?: string;
      autoGenerateNotes?: boolean;
    }): Promise<MeetImportResult>;
    importByMeetingCode(opts: {
      meetingCode: string;
      accountId?: string;
      nearMs?: number;
      title?: string;
      autoGenerateNotes?: boolean;
    }): Promise<MeetImportResult>;
    /** List the Google Docs attached to a calendar event (Gemini notes /
     *  transcript Docs) — for the per-event "import from attachment" fallback. */
    listEventDocs(opts: {
      sourceEventId: string;
      accountId?: string;
    }): Promise<{ attachments: MeetDocAttachment[] }>;
    /** Import the verbatim transcript from one attached Google Doc; notes are
     *  regenerated by our own pipeline (Gemini's summary is not reused). */
    importFromDoc(opts: {
      sourceEventId: string;
      fileId: string;
      accountId?: string;
      title?: string;
      autoGenerateNotes?: boolean;
    }): Promise<MeetImportResult>;
  };
  transcribe: {
    run(
      meetingId: string,
      numSpeakers?: number,
    ): Promise<{ ok: boolean; segments: number }>;
    rediarize(
      meetingId: string,
      numSpeakers?: number,
    ): Promise<{ ok: boolean; speakers: number; segmentsTagged: number }>;
    onProgress(
      cb: (payload: {
        meetingId: string;
        stage: string;
        pct: number;
        note?: string;
        model?: string;
      }) => void,
    ): () => void;
  };
  llm: {
    generate(
      meetingId: string,
      opts?: { modelOverride?: string },
    ): Promise<{
      ok: true;
      fullSummary: string;
      bullets: number;
      decisions: number;
      actionItems: number;
    }>;
    /** Build a copy-paste command that runs this meeting's note generation in
     *  the user's own interactive Claude Code (CLI or desktop). */
    buildClaudeCommand(args: {
      meetingId: string;
      variant: ClaudeHandoffVariant;
    }): Promise<ClaudeHandoffResult>;
    onProgress(
      cb: (payload: {
        meetingId: string;
        stage: string;
        pct: number;
        note?: string;
        model?: string;
      }) => void,
    ): () => void;
    getProviderConfig(): Promise<{
      provider: LlmProvider;
      bundled_model: string;
      bundled_models: readonly string[];
      ollama_endpoint: string;
      ollama_model: string | null;
      openai_endpoint: string;
      openai_model: string | null;
      has_openai_key: boolean;
      anthropic_endpoint: string;
      anthropic_model: string | null;
      has_anthropic_key: boolean;
      claude_code_model: string;
      claude_code_handoff_variant: ClaudeHandoffVariant;
    }>;
    setProvider(provider: LlmProvider): Promise<{ ok: boolean }>;
    setBundledModel(model: string): Promise<{ ok: boolean }>;
    setOllamaConfig(opts: {
      endpoint?: string;
      model?: string | null;
    }): Promise<{ ok: boolean }>;
    setOpenAiConfig(opts: {
      endpoint?: string;
      model?: string | null;
    }): Promise<{ ok: boolean }>;
    setOpenAiKey(key: string): Promise<{ ok: boolean }>;
    clearOpenAiKey(): Promise<{ ok: boolean }>;
    setAnthropicConfig(opts: {
      endpoint?: string;
      model?: string | null;
    }): Promise<{ ok: boolean }>;
    setAnthropicKey(key: string): Promise<{ ok: boolean }>;
    clearAnthropicKey(): Promise<{ ok: boolean }>;
    getKbFilesystemPath(): Promise<string>;
    setKbFilesystemPath(p: string): Promise<{ ok: boolean }>;
    checkKbFilesystem(override?: string): Promise<
      | {
          ok: false;
          reason: "missing" | "not_dir" | "no_access" | "empty" | "error";
          message: string;
        }
      | {
          ok: true;
          path: string;
          files: number;
          truncated: boolean;
          size_bytes: number;
          extensions: Record<string, number>;
          sample: string[];
        }
    >;
    /** Company KB = a user-managed folder. The app reads its git status/history
     *  read-only and writes .md files there; it never commits/pushes/pulls —
     *  the user's own git tooling owns versioning. */
    getCompanyKbStatus(): Promise<CompanyKbStatus>;
    /** Point the company KB at a user-managed folder (the app writes .md files
     *  there; it never commits/pushes — the user's git tooling does). */
    setCompanyKbPath(folderPath: string): Promise<CompanyKbStatus>;
    clearCompanyKbPath(): Promise<CompanyKbStatus>;
    /** KB contents grouped by section (company synced / private local) for the
     *  sidebar browser. */
    listKbEntries(): Promise<{ company: KbEntry[]; personal: KbEntry[] }>;
    /** The KB folders as recursive Markdown file trees (the Git view's
     *  arborescence browser). */
    listKbTree(): Promise<{
      companyRoot: string;
      personalRoot: string;
      company: KbTreeNode[];
      personal: KbTreeNode[];
    }>;
    /** Open a reference doc in the OS default editor (e.g. Obsidian). */
    openKbFile(filePath: string): Promise<{ ok: boolean }>;
    /** Read a KB Markdown file for in-app viewing/editing (null if missing or
     *  outside the KB roots). */
    readKbFile(filePath: string): Promise<KbFile | null>;
    /** Write (create/overwrite) a KB Markdown file. */
    writeKbFile(filePath: string, content: string): Promise<boolean>;
    /** Create a subfolder under `parent`; returns its absolute path or null. */
    createKbFolder(parent: string, name: string): Promise<string | null>;
    /** Create a new Markdown note under `parent`; returns its path or null. */
    createKbFile(parent: string, name: string): Promise<string | null>;
    /** Rename a file/folder in place; returns the new path or null. */
    renameKbEntry(filePath: string, newName: string): Promise<string | null>;
    /** Move a file/folder into another KB folder; returns the new path or null. */
    moveKbEntry(filePath: string, destDir: string): Promise<string | null>;
    /** Delete a file/folder (recursive). Refuses to delete a KB root. */
    deleteKbEntry(filePath: string): Promise<boolean>;
    /** Recent commits across both KB repos (newest first) for the Git view. */
    recentKbCommits(): Promise<
      Array<{
        repo: "company" | "personal";
        hash: string;
        date_ms: number;
        author: string;
        message: string;
      }>
    >;
    /** Uncommitted changes in the company repo (source-control panel). */
    listKbChanges(): Promise<KbChange[]>;
    /** Diff of one changed file vs HEAD (untracked → full content). */
    kbFileDiff(relPath: string): Promise<KbDiff>;
    /** Stage exactly `relPaths` (never -A) and commit with `message`. */
    commitKb(relPaths: string[], message: string): Promise<KbWriteResult>;
    /** Push the current branch to its upstream (explicit). */
    pushKb(): Promise<KbWriteResult>;
    /** Pull + merge (never rebase); surfaces conflicts, never auto-resolves. */
    pullKb(): Promise<KbWriteResult>;
    detectClaudeCode(): Promise<{
      installed: boolean;
      authed: boolean;
      version?: string;
      error?: string;
    }>;
    setClaudeCodeConfig(opts: {
      model?: string;
    }): Promise<{ ok: boolean }>;
    setClaudeCodeHandoffConfig(opts: {
      variant?: ClaudeHandoffVariant;
    }): Promise<{ ok: boolean }>;
    listClaudeCodeModels(): Promise<string[]>;
    getUsageStats(filter?: {
      billingKind?: "subscription" | "metered";
    }): Promise<{
      meetings: number;
      cost_usd: number;
      input_tokens: number;
      output_tokens: number;
      cache_creation_input_tokens: number;
      cache_read_input_tokens: number;
      duration_ms: number;
      num_turns: number;
      max_single_cost_usd: number;
      last_used_at_ms: number | null;
    }>;
    detectOllama(endpoint?: string): Promise<{
      running: boolean;
      endpoint: string;
      error?: string;
      models?: Array<{ name: string; size: number; modified_at: string }>;
    }>;
    detectOpenAi(override?: {
      endpoint?: string;
      apiKey?: string | null;
    }): Promise<{
      ok: boolean;
      endpoint: string;
      error?: string;
      models?: Array<{ id: string; owned_by?: string }>;
    }>;
    detectAnthropic(override?: {
      endpoint?: string;
      apiKey?: string | null;
    }): Promise<{
      ok: boolean;
      endpoint: string;
      error?: string;
      models?: Array<{ id: string; display_name?: string }>;
    }>;
    listBundledModels(): Promise<
      Array<{
        id: string;
        displayName: string;
        approxSizeMb: number;
        downloaded: boolean;
        downloading?: { downloadedBytes: number; totalBytes: number | null };
      }>
    >;
    downloadBundledModel(
      model: string,
    ): Promise<{ ok: boolean; alreadyRunning: boolean }>;
    deleteBundledModel(model: string): Promise<{ ok: boolean }>;
    onBundledDownloadProgress(
      cb: (payload: {
        model: string;
        downloadedBytes: number;
        totalBytes: number | null;
      }) => void,
    ): () => void;
    onBundledDownloadDone(
      cb: (payload: { model: string; ok: boolean; error?: string }) => void,
    ): () => void;
  };
  templates: {
    list(): Promise<{
      templates: NotesTemplate[];
      defaultId: string;
    }>;
    create(opts: {
      name: string;
      instructions: string;
    }): Promise<NotesTemplate>;
    update(
      id: string,
      patch: { name?: string; instructions?: string },
    ): Promise<NotesTemplate>;
    delete(id: string): Promise<{ ok: boolean }>;
    reset(id: string): Promise<NotesTemplate>;
    setDefault(id: string): Promise<{ ok: boolean }>;
    setMeetingTemplate(
      meetingId: string,
      templateId: string | null,
    ): Promise<{ ok: boolean }>;
  };
  mcp: {
    getServerInfo(): Promise<{
      scriptPath: string | null;
      claudeDesktopConfigPath: string;
      configSnippet: string;
      requiresNode: boolean;
      allowWrites: boolean;
    }>;
    setAllowWrites(allow: boolean): Promise<{ ok: boolean }>;
    revealClaudeConfig(): Promise<{
      ok: boolean;
      revealed: "file" | "directory" | "none";
      path?: string;
    }>;
    getSkillInfo(): Promise<{
      status: "not-installed" | "installed" | "outdated" | "missing";
      bundledPath: string | null;
      installedPath: string;
      bundledSize: number | null;
      installedMtimeMs: number | null;
      hasUserSection: boolean;
    }>;
    installSkill(): Promise<{
      ok: boolean;
      installedPath: string;
      error?: string;
      preservedUserSection?: boolean;
      backupPath?: string;
    }>;
    uninstallSkill(): Promise<{ ok: boolean; error?: string }>;
    revealInstalledSkill(): Promise<{
      ok: boolean;
      revealed: "file" | "parent" | "none";
    }>;
  };
  floating: {
    publishRecordingState(snapshot: RecordingStateSnapshot): void;
    getRecordingState(): Promise<RecordingStateSnapshot>;
    onRecordingState(cb: (snapshot: RecordingStateSnapshot) => void): () => void;

    requestStop(): void;
    onStopRequested(cb: () => void): () => void;

    onNotification(cb: (payload: NotificationPayload) => void): () => void;
    getNotification(): Promise<NotificationPayload | null>;
    dismissNotification(): void;
    openMeetingUrl(url: string): void;
    startScribeForEvent(eventId: string): void;
    onStartScribeForEvent(
      cb: (payload: { eventId: string }) => void,
    ): () => void;

    debugShowNotification(opts?: {
      title?: string;
      hangoutLink?: string;
      minutesUntilStart?: number;
      delaySeconds?: number;
    }): Promise<{ ok: boolean; scheduledInMs: number }>;
  };
  find: {
    start(
      query: string,
      options?: { forward?: boolean; findNext?: boolean; matchCase?: boolean },
    ): Promise<{ requestId: number }>;
    stop(
      action?: "clearSelection" | "keepSelection" | "activateSelection",
    ): Promise<{ ok: boolean }>;
    onResult(
      cb: (payload: {
        requestId: number;
        activeMatchOrdinal: number;
        matches: number;
        finalUpdate: boolean;
      }) => void,
    ): () => void;
  };
}

declare global {
  interface Window {
    scribe: ScribeAPI;
  }
}
