export const en = {
  // Common
  "common.loading": "Loading…",
  "common.save": "Save",
  "common.saving": "Saving…",
  "common.cancel": "Cancel",
  "common.delete": "Delete",
  "common.rename": "Rename",
  "common.dismiss": "Dismiss",
  "common.retry": "Retry",
  "common.reset": "Reset",
  "common.clear": "Clear",
  "common.disconnect": "Disconnect",
  "common.add": "Add",
  "common.edit": "Edit",
  "common.close": "Close",
  "common.copyFailed": "Couldn't copy to clipboard",
  "common.saveFailed": "Couldn't save",

  // Sidebar / nav
  "nav.meetings": "Meetings",
  "nav.tasks": "Tasks",
  "nav.calendar": "Calendar",
  "nav.people": "People",
  "nav.git": "Git",
  "nav.settings": "Settings",
  "nav.newFolder": "New folder",
  "nav.openSettings": "Open settings",

  // Top bar / recording
  "recording.start": "Start Scribe",
  "recording.importMeet": "Import from Meet",
  "recording.chooseVisibility": "Record as…",
  "recording.status": "Recording",
  "recording.startEvent": 'Start "{title}"',
  "recording.startingEllipsis": "Starting…",
  "recording.stop": "Stop",
  "recording.stoppingEllipsis": "Stopping…",
  "recording.linkedTooltip": 'Linked to "{title}" — started {minutes} min ago',
  "recording.levelMic": "Mic",
  "recording.levelSys": "Sys",
  "recording.micSource": "Microphone",
  "recording.micDefault": "System default",
  "recording.micUnknown": "Microphone",

  // App shell toasts
  "toast.errorTitle": "Something went wrong",
  "toast.dismissError": "Dismiss error",
  "toast.autoLinkedOne": "Auto-linked 1 speaker",
  "toast.autoLinkedMany": "Auto-linked {count} speakers",
  "toast.needsReviewSuffix": " · {count} need review",
  "toast.needsReviewSuffixOne": " · 1 needs review",
  "toast.autoLinkedDetail": "{names} from your voice library.",
  "toast.reviewInPeople": "Review in People",
  "toast.systemAudioTitle": "System audio not captured",
  "toast.systemAudioBody": "Your mic is recording, but the other participants won't be. Grant Screen Recording permission to Scribe, then start the recording again.",
  "toast.openScreenSettings": "Open Screen Recording settings",
  "toast.micUnavailableTitle": "Microphone access is off",
  "toast.micUnavailableBody": "Recording won't capture your voice. Grant Microphone permission to Scribe, then start the recording again.",
  "toast.openMicSettings": "Open Microphone settings",

  // Lazy view fallback
  "view.loading": "Loading…",

  // Meeting empty state
  "meeting.empty.title": "No meeting selected",
  "meeting.empty.hint":
    "Start a new recording from the sidebar, or pick one from the list.",
  "meeting.tab.summary": "Summary",
  "meeting.tab.transcript": "Transcript",
  "meeting.tab.tasks": "Tasks",
  "meeting.tab.bullets": "Key points",
  "meeting.tab.scratchpad": "Scratch pad",
  "git.empty":
    "No versioned note for this meeting yet — generate the notes to create its Markdown file.",
  "git.history": "History",
  "git.noCommits": "No commits yet.",
  "git.title": "Versioning",
  "git.subtitle": "Your knowledge base, versioned with git",
  "git.companyRepo": "Company repository",
  "git.structure": "Structure",
  "git.activity": "Recent activity",
  "git.meetings": "meeting notes",
  "git.docs": "docs",
  "git.emptyFolder": "No Markdown files here yet.",
  "git.changes": "Changes",
  "git.clean": "Nothing to commit — your working tree is clean.",
  "git.selectAll": "Select all",
  "git.expandAll": "Expand all",
  "git.collapseAll": "Collapse all",
  "git.commit": "Commit",
  "git.commitPlaceholder": "Commit message",
  "git.willCommit": "Commit {n} file(s)",
  "git.selectToCommit": "Select files to commit",
  "git.pull": "Pull",
  "git.push": "Push",
  "git.noDiff": "No textual changes.",
  "git.pullConflict":
    "Pull stopped on a merge conflict — resolve the conflicting files, then commit.",
  "git.errNoMessage": "Enter a commit message.",
  "git.errNoFiles": "Select at least one file to commit.",
  "git.errNotRepo": "The company folder isn’t a git repository.",
  "git.errGeneric": "Git operation failed.",
  "gitState.versioned": "Versioned",
  "gitState.versionedTip": "Tracked by git — up to date, no local changes.",
  "gitState.notVersioned": "Not versioned",
  "gitState.notVersionedTip":
    "The knowledge-base folder isn’t a git repository.",
  "gitState.local": "Local",
  "gitState.localTip":
    "Personal note — local only, never pushed to the team repo.",
  "gitState.modified": "Modified",
  "gitState.untracked": "Uncommitted",
  "gitState.added": "Added",
  "gitState.renamed": "Renamed",
  "gitState.deleted": "Deleted",
  "gitState.conflict": "Conflict",
  "gitState.changedTip": "Local changes not yet committed.",
  "diff.close": "Close changes",
  "diff.view": "View changes",
  "diff.noPage": "Open a page to see its changes.",
  "diff.notVersioned": "This page isn’t tracked by git.",
  "diff.local": "Personal note — local only, not versioned.",
  "diff.clean": "No uncommitted changes on this page.",
  "player.play": "Play",
  "player.pause": "Pause",
  "player.seek": "Seek",
  "player.mute": "Mute",
  "player.unmute": "Unmute",
  "player.volume": "Volume",

  // Summary view
  "summary.copy": "Copy full summary",
  "summary.copied": "Copied!",
  "summary.exec": "Executive summary",
  "summary.overview": "Overview",
  "summary.inDepth": "In depth",
  "summary.topicOne": "{count} topic",
  "summary.topicMany": "{count} topics",
  "summary.decisions": "Decisions",
  "summary.empty.title": "No summary yet",
  "summary.empty.generate":
    "Generate notes to produce an in-depth, multi-section summary.",
  "summary.empty.process":
    "Process the recording to transcribe and produce notes in one go.",
  "summary.processing": "Processing…",
  "summary.generateNotes": "Generate notes",
  "summary.processMeeting": "Process meeting",

  // Bullet points (Key points tab)
  "bullets.copy": "Copy key points",
  "bullets.copied": "Copied!",
  "bullets.empty.title": "No key points yet",
  "bullets.empty.generate":
    "Process the recording — key points are produced together with the notes.",
  "bullets.empty.regenerate":
    "Regenerate the notes to produce key points for this meeting.",

  // Scratch pad
  "scratchpad.placeholder":
    "Jot down anything — notes, follow-ups, links. Saved automatically.",
  "scratchpad.saving": "Saving…",
  "scratchpad.saved": "Saved",

  // Notes / action items (Tasks tab)
  "notes.empty.title": "No tasks yet",
  "notes.empty.generate": "Generate notes to extract action items per speaker.",
  "notes.empty.process":
    "Process the recording to transcribe and extract action items.",
  "notes.unassigned": "Unassigned",

  // Meeting header
  "header.time": "Time",
  "header.speakers": "Speakers",
  "header.status": "Status",
  "header.versioning": "Versioning",
  "header.visibility": "Sharing",
  "header.event": "Event",
  "header.tags": "Tags",
  "header.kb": "Knowledge base",
  "kbSection.company": "Team",
  "kb.openExternal": "Open externally",
  "kb.startMeetingNote": "Start meeting note",
  "kb.newFolder": "New folder",
  "kb.create": "Create",
  "kb.namePlaceholder": "Name…",
  "kb.deleteConfirm": "Delete “{name}”? This can’t be undone.",
  "kb.docNotFound": "File not found.",
  "kb.copy": "Copy",
  "kb.copied": "Copied",
  "kb.dragHandle": "Drag to move",
  "kb.moveFailed": "Couldn’t move — a file or folder with that name may already exist there.",
  "kb.moveRestart": "Restart the app to enable moving files (the running app predates this update).",
  "kbMove.shareTitle": "Share with the team?",
  "kbMove.shareBody":
    "This moves it into the team folder tracked by git. Once you commit and push, your colleagues will see it.",
  "kbMove.shareConfirm": "Move to Team",
  "kbMove.privateTitle": "Make it private?",
  "kbMove.privateBody":
    "This moves it out of the shared team folder, back into your local, private notes. Your colleagues will no longer receive it.",
  "kbMove.privateConfirm": "Move to Personal",
  "kbSection.personal": "Personal",
  "header.pipeline": "Pipeline",
  "header.tagVoices": "Tag voices",
  "header.hide": "Hide",
  "header.show": "Show",
  "header.hidePipeline": "Hide pipeline details",
  "header.meetingActions": "Meeting actions",
  "header.reprocess": "Re-process meeting",
  "header.process": "Process meeting",
  "header.retranscribe": "Re-transcribe only",
  "header.transcribeOnly": "Transcribe only",
  "header.rediarizeOnly": "Re-diarize only",
  "header.regenerate": "Re-generate notes only",
  "header.generateOnly": "Generate notes only",
  "header.chooseEvent": "Choose event…",
  "header.addTag": "Add tag",
  "header.titleLabel": "Meeting title",
  "header.deleteConfirmTitle": "Delete meeting?",
  "header.deleteConfirmDesc":
    "This permanently deletes the recording, transcript and notes.",

  // Meeting status
  "status.recording": "Recording",
  "status.recorded": "Recorded",
  "status.transcribing": "Transcribing",
  "status.transcribed": "Transcribed",
  "status.diarized": "Diarized",
  "status.done": "Done",
  "status.error": "Error",

  // People
  "people.title": "People",
  "people.countOne": "1 voice",
  "people.countMany": "{count} voices",
  "people.empty.title": "No voices yet",
  "people.openLastMeeting": "Open last meeting",
  "people.you": "You",
  "people.markAsMe": "This is me",
  "people.unmarkMe": "Not me",

  // Tasks
  "tasks.title": "Tasks",
  "tasks.toggle.open": "Open tasks",
  "tasks.toggle.done": "Done tasks",
  "tasks.toggle.all": "All tasks",
  "tasks.personal.title": "Personal",
  "tasks.personal.placeholder": "Add a personal task and press Enter…",
  "tasks.personal.empty": "No personal tasks. Add one above.",
  "tasks.meetings.title": "From meetings",
  "tasks.meetings.empty": "No action items from meetings yet.",
  "tasks.delete": "Delete task",
  "tasks.openMeeting": "Open meeting",
  "tasks.group.overdue": "Overdue",
  "tasks.group.today": "Today",
  "tasks.group.thisWeek": "This week",
  "tasks.group.later": "Later",
  "tasks.group.noDate": "No date",
  "tasks.group.todayMeetings": "Today's meetings",
  "tasks.group.older": "Older",
  "tasks.filter.assignee": "Assignee",
  "tasks.filter.anyone": "Anyone",
  "tasks.filter.me": "Me",
  "tasks.filter.priority": "Priority",
  "tasks.filter.priorityAny": "Any priority",
  "tasks.filter.due": "Due date",
  "tasks.filter.dueAny": "Any due date",
  "tasks.filter.search": "Search tasks…",
  "tasks.filter.reset": "Reset filters",
  "tasks.filter.clear": "Clear filter",
  "tasks.empty.title": "No tasks found",
  "tasks.empty.desc": "Try clearing your search or resetting your filters",
  "tasks.priority.none": "None",
  "tasks.priority.low": "Low",
  "tasks.priority.medium": "Medium",
  "tasks.priority.high": "High",
  "tasks.priority.set": "Set priority",
  "tasks.due.set": "Set date",
  "tasks.due.tomorrow": "Tomorrow",
  "tasks.due.nextWeek": "Next week",
  "tasks.due.custom": "Pick a date…",
  "tasks.due.clear": "Clear date",
  "tasks.add": "Add task",
  "tasks.addPlaceholder": "New task…",
  "tasks.duplicate": "Duplicate",
  "tasks.copyAll": "Copy all",
  "tasks.more": "More actions",

  // Calendar
  "calendar.title": "Calendar",
  "calendar.notConnected": "No calendar connected.",
  "calendar.resync": "Resync",
  "meet.import": "Import from Google Meet",
  "meet.notConnected": "Connect a Google account first.",
  "meet.dialogTitle": "Import a Google Meet recording",
  "meet.dialogDesc":
    "Pick a recent meeting — its transcript runs through your usual notes pipeline.",
  "meet.loading": "Loading your Meet meetings…",
  "meet.empty": "No recent Google Meet meetings found.",
  "meet.transcriptReady": "Transcript ready",
  "meet.noTranscript": "No transcript yet",
  "meet.alreadyImported": "Already imported",
  "meet.importAction": "Import",
  "meet.importing": "Importing…",
  "meet.fetchTranscript": "Fetch Meet transcript",
  "meet.fetching": "Fetching…",
  "meet.noCode": "Could not read the Meet link for this event.",
  "meet.docsFallback": "Not on the Meet API — import from an attached Google Doc:",
  "meet.docsNone": "No Google Doc is attached to this event.",
  "meet.lookingDocs": "Looking for attachments…",
  "meet.transcriptBadge": "Transcript",
  "claudeCode.menuItem": "Generate via Claude Code…",
  "claudeCode.title": "Generate via Claude Code",
  "claudeCode.desc":
    "Run note generation in YOUR Claude Code (scribe MCP + skills + KB) for best quality. Paste the command below; the notes are written back into Scribe.",
  "claudeCode.variantCli": "Terminal (CLI)",
  "claudeCode.variantDesktop": "Claude Code app",
  "claudeCode.copy": "Copy",
  "claudeCode.copied": "Copied!",
  "claudeCode.hintCli":
    "Paste into a terminal. Claude Code opens in your knowledge base and writes the notes back into Scribe.",
  "claudeCode.hintDesktop":
    "Open your knowledge base as the project in Claude Code, then paste this prompt.",
  "claudeCode.afterRun":
    "When Claude finishes, re-select the meeting here to see the notes.",
  "claudeCode.loading": "Preparing the command…",
  "claudeCode.runInTerminal": "Run in Scribe terminal",
  "claudeCode.openClaudeApp": "Open Claude app",
  "claudeCode.launching":
    "Opening Claude… if nothing happens, use Copy or Run in terminal.",
  "terminal.title": "Terminal",
  "terminal.restart": "Restart",
  "terminal.close": "Close terminal",
  "calendar.resyncing": "Syncing…",
  "calendar.view": "Calendar view",
  "calendar.listView": "List view",
  "calendar.monthView": "Month view",
  "calendar.prevMonth": "Previous month",
  "calendar.nextMonth": "Next month",
  "calendar.today": "Today",
  "calendar.tomorrow": "Tomorrow",
  "calendar.yesterday": "Yesterday",

  // Settings — section nav
  "settings.title": "Settings",
  "settings.section.general": "General",
  "settings.section.general.desc": "App preferences",
  "settings.section.appearance": "Appearance",
  "settings.section.appearance.desc": "Theme, colours, fonts & layout",
  "settings.section.transcription": "Transcription",
  "settings.section.transcription.desc": "WhisperX engine",
  "settings.section.ai": "AI provider",
  "settings.section.ai.desc": "Notes & summaries engine",
  "settings.section.companyKb": "Knowledge base",
  "settings.section.companyKb.desc": "Shared team KB via Git",
  "settings.section.templates": "Notes templates",
  "settings.section.templates.desc": "Prompt presets per meeting type",
  "settings.section.speakers": "Speaker labels",
  "settings.section.speakers.desc": "Diarization access",
  "settings.section.voiceLibrary": "Voice library",
  "settings.section.voiceLibrary.desc": "Known voices",
  "settings.section.calendar": "Calendar",
  "settings.section.calendar.desc": "Google Calendar",
  "settings.section.claudeMcp": "Claude integration",
  "settings.section.claudeMcp.desc": "Claude Desktop / Code MCP",
  "settings.section.about": "About",
  "settings.section.about.desc": "Version & links",

  // Settings — language
  "settings.language.title": "Language",
  "settings.language.desc":
    "Choose the language for Scribe's interface and for the AI that transcribes and summarises your meetings.",
  "settings.language.display": "Display language",
  "settings.language.display.desc": "Language used across the Scribe interface.",
  "settings.language.ai": "AI language",
  "settings.language.ai.desc":
    "Language used for transcription and meeting notes. Auto-detect picks up the spoken language automatically.",
  "settings.language.auto": "Auto-detect",
  "settings.language.placeholder": "Select…",

  // Settings — appearance
  "settings.appearance.title": "Appearance",
  "settings.appearance.desc":
    "Pick a theme or let Scribe follow your system preference.",
  "settings.appearance.theme": "Theme",
  "settings.appearance.theme.desc":
    "Switch between light and dark, or follow the system. Press D anywhere to toggle.",
  "settings.appearance.theme.system": "System",
  "settings.appearance.theme.light": "Light",
  "settings.appearance.theme.dark": "Dark",
  "settings.appearance.accent": "Accent colour",
  "settings.appearance.accent.desc":
    "Tints links, buttons and selection highlights across the app.",
  "settings.appearance.accent.indigo": "Indigo",
  "settings.appearance.accent.violet": "Violet",
  "settings.appearance.accent.blue": "Blue",
  "settings.appearance.accent.teal": "Teal",
  "settings.appearance.accent.emerald": "Emerald",
  "settings.appearance.accent.amber": "Amber",
  "settings.appearance.accent.rose": "Rose",
  "settings.appearance.accent.pink": "Pink",
  "settings.appearance.accent.black": "Black",
  "settings.appearance.accent.gray": "Grey",
  "settings.appearance.fontUi": "Interface font",
  "settings.appearance.fontUi.desc":
    "Used for the app's text and headings.",
  "settings.appearance.fontMono": "Monospace font",
  "settings.appearance.fontMono.desc":
    "Used for transcript timestamps and code.",
  "settings.appearance.font.system": "System",
  "settings.appearance.font.serif": "Serif",
  "settings.appearance.font.custom": "Custom…",
  "settings.appearance.font.customPlaceholder": "Font name (e.g. Menlo)",
  "settings.appearance.sidebarWidth": "Sidebar width",
  "settings.appearance.sidebarWidth.desc":
    "Drag the sidebar edge for finer control, or reset to default.",
  "settings.appearance.card.theme": "Theme & colours",
  "settings.appearance.card.theme.desc":
    "Light/dark mode, colour palette and accent.",
  "settings.appearance.card.typography": "Typography",
  "settings.appearance.card.typography.desc": "Fonts and text size.",
  "settings.appearance.card.layout": "Layout",
  "settings.appearance.card.layout.desc":
    "Density, corners, zoom and sidebar.",
  "settings.appearance.card.advanced": "Advanced",
  "settings.appearance.card.advanced.desc": "Custom CSS and reset.",
  "settings.appearance.palette": "Colour palette",
  "settings.appearance.palette.desc":
    "Re-tints the whole interface — works in both light and dark mode.",
  "settings.appearance.palette.default": "Default",
  "settings.appearance.palette.slate": "Slate",
  "settings.appearance.palette.sepia": "Sepia",
  "settings.appearance.palette.nord": "Nord",
  "settings.appearance.palette.forest": "Forest",
  "settings.appearance.palette.contrast": "High contrast",
  "settings.appearance.accent.custom": "Custom colour",
  "settings.appearance.fontSize": "Font size",
  "settings.appearance.fontSize.desc":
    "Scales all text without changing the layout.",
  "settings.appearance.density": "Density",
  "settings.appearance.density.desc": "Spacing between interface elements.",
  "settings.appearance.density.compact": "Compact",
  "settings.appearance.density.default": "Default",
  "settings.appearance.density.comfortable": "Comfortable",
  "settings.appearance.radius": "Corner roundness",
  "settings.appearance.radius.desc":
    "Roundness of buttons, cards and panels.",
  "settings.appearance.radius.none": "Square",
  "settings.appearance.radius.small": "Subtle",
  "settings.appearance.radius.default": "Default",
  "settings.appearance.radius.large": "Round",
  "settings.appearance.radius.xl": "Extra round",
  "settings.appearance.zoom": "Interface zoom",
  "settings.appearance.zoom.desc": "Magnifies the whole window.",
  "settings.appearance.customCss": "Custom CSS",
  "settings.appearance.customCss.desc":
    "Injected into the main window — the ultimate theming escape hatch. Leave empty to disable.",
  "settings.appearance.customCss.apply": "Apply",
  "settings.appearance.reset": "Reset appearance",
  "settings.appearance.reset.desc":
    "Back to the default theme, colours, fonts and layout.",

  // Settings — transcription / WhisperX
  "settings.whisperx.title": "WhisperX engine",
  "settings.whisperx.desc":
    "WhisperX delivers much better quality than the built-in transcriber and identifies speakers. About 2 GB of Python dependencies are installed locally on first setup.",
  "settings.whisperx.install": "Install",
  "settings.whisperx.reinstall": "Re-install",
  "settings.whisperx.retry": "Retry install",
  "settings.whisperx.status.installed": "Installed and ready",
  "settings.whisperx.status.installing": "Installing… this can take 3–5 minutes",
  "settings.whisperx.status.notInstalled":
    "Not installed — Scribe is using the built-in transcriber",
  "settings.whisperx.status.error": "Error",
  "settings.whisperx.status.checking": "Checking…",
  "settings.whisperx.preparing": "Preparing…",

  // Settings — speakers / HF token
  "settings.hf.title": "HuggingFace access token",
  "settings.hf.descPrefix":
    "Paste a free HuggingFace token to enable automatic speaker labelling. You need to accept the",
  "settings.hf.descSuffix":
    "terms first. Stored encrypted in macOS Keychain.",
  "settings.hf.placeholder": "hf_xxxxxxxxxxxxxxxxxxxxxxxx",
  "settings.hf.getToken": "Get a token →",

  // Settings — voice library
  "settings.voice.title": "Known voices",
  "settings.voice.desc":
    "Voices Scribe has learned so far. New meetings auto-match speakers against this list — rename or remove an entry to reset it.",
  "settings.voice.empty":
    "No voices learned yet. Tag speakers in a processed meeting and they appear here.",
  "settings.voice.meetingOne": "{count} meeting",
  "settings.voice.meetingMany": "{count} meetings",
  "settings.voice.deleteEntry": "Delete from library",
  "settings.voice.deleteTitle": "Remove this voice?",
  "settings.voice.deleteDesc":
    "This entry leaves your voice library. Past meetings keep the name; future ones won't auto-recognize this voice.",
  "settings.voice.clickToRename": "Click to rename",

  // Settings — calendar (OAuth)
  "settings.cal.creds.title": "OAuth credentials",
  "settings.cal.creds.desc":
    "Scribe needs a personal Google OAuth client to access your calendar. One-time setup.",
  "settings.cal.creds.checking": "Checking…",
  "settings.cal.creds.notConfigured": "Not configured yet.",
  "settings.cal.creds.showMe": "Show me how",
  "settings.cal.creds.clear": "Clear credentials",
  "settings.cal.accounts.title": "Connected accounts",
  "settings.cal.accounts.desc":
    "Sign into one or more Google accounts to import their calendars.",
  "settings.cal.accounts.needCreds":
    "Add OAuth credentials above before connecting an account.",
  "settings.cal.accounts.connect": "Connect Google Calendar",
  "settings.cal.accounts.waiting": "Waiting for browser…",
  "settings.cal.accounts.addAnother": "Add another account",
  "settings.cal.accounts.syncNow": "Sync now",
  "settings.cal.accounts.disconnect": "Disconnect",
  "settings.cal.accounts.disconnectTitle": "Disconnect this account?",
  "settings.cal.accounts.disconnectDesc":
    "Recordings already linked stay. New events from this account stop syncing.",
  "settings.cal.accounts.connectedOn": "connected {date}",
  "settings.cal.wizard.title": "Set up Google Calendar",
  "settings.cal.wizard.clientId": "Client ID",
  "settings.cal.wizard.clientSecret": "Client secret",
  "settings.cal.wizard.save": "Save credentials",

  // Settings — about
  "settings.about.title": "Scribe",
  "settings.about.desc": "Local-first meeting capture.",
  "settings.about.version": "Version",
  "settings.about.version.desc": "Current release on this machine.",
  "settings.about.storage": "Storage",
  "settings.about.storage.desc":
    "Recordings, transcripts, and the voice library are stored locally under ~/Library/Application Support/Scribe.",
  "settings.about.diar": "Diarization model",
  "settings.about.diar.desc":
    "pyannote/speaker-diarization-3.1 via HuggingFace.",
  "settings.about.diar.link": "Model page →",
  "settings.about.engine": "Transcription engine",
  "settings.about.engine.desc": "WhisperX — m-bain/whisperX.",
  "settings.about.engine.link": "GitHub →",

  // Settings — AI provider
  "settings.ai.title": "Notes engine",
  "settings.ai.desc":
    "Choose how Scribe writes meeting notes and summaries. Bundled runs entirely on-device; Ollama and OpenAI-compatible let you use any local or remote model that follows their API.",
  "settings.ai.provider": "Provider",
  "settings.ai.provider.desc": "Active engine used to generate notes.",
  "settings.ai.provider.bundled": "Bundled (on-device)",
  "settings.ai.provider.ollama": "Ollama",
  "settings.ai.provider.openai": "OpenAI-compatible",
  "settings.ai.provider.anthropic": "Claude API (Anthropic key)",
  "settings.ai.provider.claudeCode": "Claude Code (claude -p)",
  "settings.ai.provider.claudeCodeHandoff": "Claude copy (terminal / desktop)",
  "settings.ai.claudeCodeHandoff.desc":
    "Doesn't generate in-app — it builds a ready-to-run command you paste into your own Claude Code (terminal or desktop app), where the scribe MCP and KB skills run at full quality. When it finishes, the notes sync back automatically.",
  "settings.ai.claudeCodeHandoff.variant": "Command style",
  "settings.ai.claudeCodeHandoff.variantDesc":
    "Terminal one-liner, or a bare prompt for the Claude Code desktop app.",
  "settings.ai.claudeCodeHandoff.preview": "Command",
  "settings.ai.claudeCodeHandoff.previewDesc":
    "Preview the copy-command for the selected meeting.",
  "settings.ai.claudeCodeHandoff.previewBtn": "Show command…",
  "settings.ai.claudeCodeHandoff.previewNoMeeting": "Select a meeting first",
  "settings.ai.bundled.model": "Model",
  "settings.ai.bundled.model.desc":
    "Stored under ~/Library/Application Support/Scribe/models. Models larger than the default Gemma 3 (4B) need to be downloaded explicitly before they can be used.",
  "settings.ai.bundled.downloaded": "Downloaded",
  "settings.ai.bundled.download": "Download",
  "settings.ai.bundled.downloading": "Downloading…",
  "settings.ai.bundled.selected": "Selected",
  "settings.ai.bundled.select": "Select",
  "settings.ai.bundled.notDownloadedHint":
    "Download this model before generating notes with it.",
  "settings.ai.bundled.downloadFailed": "Download failed",
  "settings.ai.bundled.delete": "Unload",
  "settings.ai.bundled.deleteConfirm": "Confirm",
  "settings.ai.ollama.endpoint": "Endpoint",
  "settings.ai.ollama.endpoint.desc":
    "URL of your Ollama server. Default works for the local app on port 11434.",
  "settings.ai.ollama.model": "Model",
  "settings.ai.ollama.model.placeholder": "Select a model",
  "settings.ai.ollama.noModels":
    "No models found. Run `ollama pull <model>` and refresh.",
  "settings.ai.openai.endpoint": "Endpoint",
  "settings.ai.openai.endpoint.desc":
    "OpenAI-compatible base URL. Works with OpenAI, LM Studio, vLLM, OpenRouter, Together, Groq, etc.",
  "settings.ai.openai.apiKey": "API key",
  "settings.ai.openai.apiKey.desc":
    "Stored locally and encrypted via your OS keychain.",
  "settings.ai.openai.apiKey.placeholder": "sk-…",
  "settings.ai.openai.apiKey.saved": "Key saved",
  "settings.ai.openai.model": "Model",
  "settings.ai.openai.model.placeholder": "Select a model",
  "settings.ai.openai.noModels":
    "No models returned. Check the endpoint and key, then refresh.",
  "settings.ai.anthropic.endpoint": "Endpoint",
  "settings.ai.anthropic.endpoint.desc":
    "Anthropic API base URL. The default points at api.anthropic.com.",
  "settings.ai.anthropic.apiKey": "API key",
  "settings.ai.anthropic.apiKey.desc":
    "Stored locally and encrypted via your OS keychain. Get one at console.anthropic.com.",
  "settings.ai.anthropic.apiKey.placeholder": "sk-ant-…",
  "settings.ai.anthropic.apiKey.saved": "Key saved",
  "settings.ai.anthropic.model": "Model",
  "settings.ai.anthropic.model.placeholder": "Select a model",
  "settings.ai.anthropic.noModels":
    "No models returned. Check the key and refresh.",
  "settings.ai.companyKb.label": "Company knowledge base",
  "kbGate.title": "Choose a knowledge-base folder",
  "kbGate.desc":
    "Recording and note generation are off until you pick the folder where Scribe writes your notes.",
  "kbGate.chooseFolder": "Choose folder…",
  "settings.ai.companyKb.repoLabel": "Folder",
  "settings.ai.companyKb.desc":
    "Point Scribe at a folder you manage (a git clone, a synced folder, or an Obsidian vault). Scribe writes meeting notes there; you (or your git tooling) handle commit & push.",
  "settings.ai.companyKb.repoPlaceholder": "/Users/you/company-kb",
  "settings.ai.companyKb.connect": "Connect",
  "settings.ai.companyKb.disconnect": "Disconnect",
  "settings.ai.companyKb.busy": "Working…",
  "settings.ai.companyKb.notConfigured": "Not configured",
  "settings.ai.companyKb.upToDate": "Up to date",
  "settings.ai.companyKb.localChanges": "local changes",
  "settings.ai.companyKb.conflict": "merge conflict — resolve in the folder",
  "settings.ai.companyKb.lastSync": "Last sync:",
  "settings.ai.companyKb.never": "never",
  "settings.ai.companyKb.errorPrefix": "Error:",
  "settings.ai.claudeCode.status": "CLI status",
  "settings.ai.claudeCode.statusDesc":
    "Runs `claude -p` against the local Claude Code CLI under your Pro/Max subscription. No API key, no per-token billing — usage counts against the subscription quota (until 15 June 2026, then against a separate $100/mo programmatic credit pool at API rates).",
  "settings.ai.claudeCode.notInstalled":
    "claude CLI not found on PATH. Install Claude Code first.",
  "settings.ai.claudeCode.notAuthed":
    "claude CLI found but not logged in. Run `claude login` in a terminal.",
  "settings.ai.claudeCode.ready": "Ready",
  "settings.ai.claudeCode.model": "Model",
  "settings.ai.claudeCode.askOption": "Ask each time",
  "settings.ai.claudeCode.askDesc":
    "Pick a model before every generation. Useful when you want to use Haiku for standups and Opus for strategy meetings without changing settings each time.",
  "settings.ai.claudeCode.kbDesc":
    "Absolute path to a folder the CLI agent can read. Passed as `--add-dir`. Leave empty to run without extra filesystem access.",
  "settings.ai.claudeCode.usage.title": "Usage",
  "settings.ai.claudeCode.usage.desc":
    "Lifetime totals across all meetings processed via Claude Code. Cost is the API-equivalent value reported by the CLI — under your active Max subscription it's absorbed; after 15 June 2026 it draws from the programmatic credit pool.",
  "settings.ai.claudeCode.usage.emptyDesc":
    "No meetings processed yet with this provider.",
  "settings.ai.test": "Test connection",
  "settings.ai.test.ok": "Connected",
  "settings.ai.test.fail": "Connection failed",
  "settings.ai.save": "Save",
  "settings.ai.clear": "Clear",

  // Settings — Notes templates
  "settings.templates.title": "Notes templates",
  "settings.templates.desc":
    "A template is the persona and focus Scribe uses to write notes. The output schema (summary, sections, decisions, action items, tags) is locked — you edit how the LLM is briefed, not what it produces.",
  "settings.templates.default": "Default template",
  "settings.templates.default.desc":
    "Used for any meeting that doesn't have its own template picked.",
  "settings.templates.builtin": "Built-in",
  "settings.templates.custom": "Custom",
  "settings.templates.edit": "Edit",
  "settings.templates.save": "Save",
  "settings.templates.cancel": "Cancel",
  "settings.templates.reset": "Reset to default",
  "settings.templates.delete": "Delete",
  "settings.templates.new": "New template",
  "settings.templates.name": "Name",
  "settings.templates.name.placeholder": "e.g. Customer onboarding call",
  "settings.templates.instructions": "Instructions",
  "settings.templates.instructions.placeholder":
    "Describe the meeting type and what the LLM should focus on. Example: \"You are summarizing a one-on-one. Be candid about concerns raised. Action items must have a clear owner.\"",
  "settings.templates.create": "Create template",
  "settings.templates.confirmDelete":
    "Delete this template? Meetings that use it will fall back to the default.",

  // Settings — Claude integration (MCP server)
  "settings.mcp.title": "Claude Desktop & Code integration",
  "settings.mcp.desc":
    "Expose your Scribe meetings to Claude via the Model Context Protocol. Once configured, Claude can list, read, search, and summarise your meetings — combining their content with anything else it can reach (your Obsidian vault, web, code, etc.).",
  "settings.mcp.status": "Server",
  "settings.mcp.status.desc":
    "Whether the bundled MCP server script is available on disk.",
  "settings.mcp.status.ready": "Ready",
  "settings.mcp.status.notBuilt":
    "Not built yet. In dev, run `npm run build:mcp` and click Re-check.",
  "settings.mcp.recheck": "Re-check",
  "settings.mcp.scriptPath": "Server path",
  "settings.mcp.scriptPath.desc":
    "Absolute path to the MCP server. Reference this in your Claude config.",
  "settings.mcp.snippet": "Config snippet",
  "settings.mcp.snippet.desc":
    "Merge this into claude_desktop_config.json under \"mcpServers\".",
  "settings.mcp.snippet.copy": "Copy snippet",
  "settings.mcp.snippet.copied": "Copied",
  "settings.mcp.claudeConfig": "Claude Desktop config",
  "settings.mcp.claudeConfig.desc":
    "Open the folder containing claude_desktop_config.json so you can edit it.",
  "settings.mcp.claudeConfig.reveal": "Reveal in Finder",
  "settings.mcp.allowWrites": "Allow Claude to edit",
  "settings.mcp.allowWrites.desc":
    "When enabled, Claude can rewrite summaries, add/check action items, retag meetings, rename speakers, and edit titles. Every change is logged to {userData}/logs/mcp.log. Default off.",
  "settings.mcp.allowWrites.on": "Writes enabled",
  "settings.mcp.allowWrites.off": "Read-only",
  "settings.mcp.nodeRequirement":
    "The MCP server uses Node's built-in SQLite module — it requires Node 22 or newer. macOS Claude Desktop bundles a recent Node, but if you see startup errors check that `node --version` reports 22.x.",

  // Settings — Claude skill
  "settings.mcp.skill.title": "Claude skill",
  "settings.mcp.skill.desc":
    "Install the `scribe-mcp` skill globally for Claude Desktop and Claude Code. The skill teaches Claude when to use Scribe's MCP tools — listing meetings, rewriting summaries, bulk-adding action items — and how to combine them with your own domain vocabulary.",
  "settings.mcp.skill.status": "Status",
  "settings.mcp.skill.status.desc":
    "Whether the bundled skill matches what's installed under ~/.claude/skills/.",
  "settings.mcp.skill.status.installed": "Installed (up to date)",
  "settings.mcp.skill.status.outdated":
    "Scribe's part is outdated. Update refreshes it and keeps your additions.",
  "settings.mcp.skill.userSection":
    "Personal section detected — preserved on update and ignored by the up-to-date check.",
  "settings.mcp.skill.preserved": "Updated. Your personal section was preserved.",
  "settings.mcp.skill.backedUp":
    "Updated. The previous file had no personal-section marker, so it was backed up to:",
  "settings.mcp.skill.status.notInstalled": "Not installed",
  "settings.mcp.skill.status.missing":
    "Bundled skill missing (dev: ensure mcp-server/skills/scribe-mcp/SKILL.md exists).",
  "settings.mcp.skill.path": "Install path",
  "settings.mcp.skill.path.desc":
    "Standard global location Claude reads on startup.",
  "settings.mcp.skill.actions": "Actions",
  "settings.mcp.skill.actions.desc":
    "Install copies the bundled skill into ~/.claude/skills/. Your personal section (below the marker) is preserved on update. Restart Claude Desktop for changes to take effect.",
  "settings.mcp.skill.install": "Install skill",
  "settings.mcp.skill.update": "Update skill",
  "settings.mcp.skill.upToDate": "Up to date",
  "settings.mcp.skill.uninstall": "Uninstall",
  "settings.mcp.skill.reveal": "Reveal in Finder",
  "settings.mcp.skill.bundledMissing":
    "Cannot install: bundled skill file not found. Build the app and try again.",

  // Command palette
  "palette.placeholder": "Type a command or search…",
  "palette.placeholder.sub": "Choose an option…",
  "palette.searching": "Searching…",
  "palette.noResults": "No results for “{query}”.",
  "palette.openHint": "Search & commands",
  "palette.group.actions": "Actions",
  "palette.group.navigation": "Navigation",
  "palette.group.view": "View",
  "palette.group.meetings": "Meetings",
  "palette.group.recent": "Recent",
  "palette.group.docs": "Documents",
  "palette.group.people": "People",
  "palette.group.tags": "Tags",
  "palette.group.preferences": "Preferences",
  "palette.nav.goTo": "Go to {target}",
  "palette.nav.settingsSection": "Settings: {section}",
  "palette.view.show": "Show {tab}",
  "palette.action.processMeeting": "Process meeting",
  "palette.action.clearTagFilter": "Clear tag filter",
  "palette.action.find": "Find in page",
  "palette.action.pin": "Pin meeting",
  "palette.action.unpin": "Unpin meeting",
  "palette.action.closeTab": "Close current tab",
  "palette.action.refresh": "Refresh view",
  "palette.action.terminalOpen": "Open terminal panel",
  "palette.action.terminalClose": "Close terminal panel",
  "palette.action.diffOpen": "Show page changes",
  "palette.action.diffClose": "Hide page changes",
  "palette.action.chooseKb": "Choose knowledge-base folder…",
  "palette.action.chooseKb.sub":
    "Required before recording or generating notes",
  "palette.action.zoomIn": "Zoom in",
  "palette.action.zoomOut": "Zoom out",
  "palette.action.zoomReset": "Reset zoom",
  "palette.page.theme": "Theme",
  "palette.page.palette": "Colour palette",
  "palette.page.accent": "Accent colour",
  "palette.page.density": "Density",
  "palette.page.fontScale": "Text size",
  "palette.page.language": "Display language",
  "palette.person.hint": "Open the People view",
  "palette.tag.hint": "Filter meetings by this tag",
  "palette.matchedIn.title": "Title",
  "palette.matchedIn.transcript": "Transcript",
  "palette.matchedIn.tag": "Tag",
  "palette.matchedIn.summary": "Summary",
  "palette.hint.navigate": "navigate",
  "palette.hint.select": "select",
  "palette.hint.back": "back",
  "palette.hint.close": "close",

  // Top bar
  "topbar.terminal": "Terminal",
  "topbar.diff": "Page changes",
  "topbar.transcription.label": "Transcription mode",
  "topbar.transcription.local": "Local · Whisper",
  "topbar.transcription.online": "Online · Meet",
  "settings.transcription.mode.desc":
    "Choose how you capture meetings: record locally with WhisperX, or import a transcript from Google Meet.",

  // Find-in-page bar (Cmd+F)
  "find.placeholder": "Find on page",
  "find.matches": "{current} of {total}",
  "find.noMatches": "No matches",
  "find.previous": "Previous match",
  "find.next": "Next match",
  "find.matchCase": "Match case",
  "find.close": "Close find",

  // Pipeline badges (meeting header)
  "pipeline.transcribe": "Transcribe",
  "pipeline.align": "Align",
  "pipeline.diarize": "Diarize",
  "pipeline.notes": "Notes",

  // Usage badges (meeting header)
  "usage.kb": "KB",
  "usage.calls": "{count} calls",
  "usage.sub": "sub",
  "usage.tip.model": "Model: {value}",
  "usage.tip.input": "Input: {value}",
  "usage.tip.output": "Output: {value}",
  "usage.tip.cacheRead": "Cache read: {value}",
  "usage.tip.cacheWrite": "Cache write: {value}",
  "usage.tip.cost": "Cost: {value}",
  "usage.tip.costSub": " (would-be at API rates; subscription absorbs it)",
  "usage.tip.turns": "Turns: {value}",
  "usage.tip.duration": "Duration: {value}s",
  "usage.tip.session": "Session: {value}",

  // Claude Code usage stats (settings)
  "settings.ai.claudeCode.usage.meetings": "Meetings",
  "settings.ai.claudeCode.usage.tokens": "Tokens in / out",
  "settings.ai.claudeCode.usage.cacheRead": "Cache read",
  "settings.ai.claudeCode.usage.cost": "Cost (API-equiv)",
  "settings.ai.claudeCode.usage.avg": "Avg / meeting",
  "settings.ai.claudeCode.usage.totalTime": "Total time",
  "settings.ai.claudeCode.usage.lastRun": "Last run",

  // Relative time
  "time.justNow": "just now",
  "time.minAgo": "{value} min ago",
  "time.hoursAgo": "{value}h ago",
  "time.daysAgoShort": "{value}d ago",
  "time.daysAgo": "{count} days ago",

  // Common additions
  "common.email": "Email",
  "common.plusMore": "+{count} more",

  // People view
  "people.heardInOne": "Heard in 1 meeting",
  "people.heardInMany": "Heard in {count} meetings",
  "people.lastOn": "last on {date}",
  "people.delete.title": "Remove this voice?",
  "people.delete.body":
    "“{name}” will be removed from your voice library. Past meetings keep the speaker name, but future meetings won't auto-recognize this voice. You can re-create the entry by tagging them again.",

  // Processing — steps
  "processing.step.mixAudio": "Mix audio",
  "processing.step.alignWords": "Align words",
  "processing.step.identifySpeakers": "Identify speakers",

  // Processing — stages
  "processing.stage.starting": "Preparing",
  "processing.stage.mixing": "Mixing audio tracks",
  "processing.stage.loadingRuntime": "Loading runtime",
  "processing.stage.loadingAudio": "Reading audio",
  "processing.stage.loadingModel": "Loading Whisper model",
  "processing.stage.transcribing": "Transcribing speech",
  "processing.stage.transcribed": "Transcription ready",
  "processing.stage.loadingAlign": "Loading aligner",
  "processing.stage.aligning": "Aligning word timestamps",
  "processing.stage.alignFailed": "Alignment unavailable",
  "processing.stage.loadingDiarize": "Loading diarizer",
  "processing.stage.diarizeLoaded": "Diarizer ready",
  "processing.stage.diarizing": "Listening for speakers",
  "processing.stage.diarizeSegments": "Mapping segments",
  "processing.stage.diarizeAssigned": "Assigning speakers",
  "processing.stage.diarizeFailed": "Diarization unavailable",
  "processing.stage.diarizeSkipped": "Diarization skipped",
  "processing.stage.serializing": "Finalizing transcript",
  "processing.stage.model": "Preparing language model",
  "processing.stage.loading": "Loading language model",
  "processing.stage.generating": "Writing summary & action items",
  "processing.stage.agent": "Reading knowledge base",
  "processing.stage.writing": "Saving notes",

  // Processing — headlines
  "processing.headline.generate": "Generating notes",
  "processing.headline.transcribe": "Processing transcript",
  "processing.headline.diarize": "Re-diarizing",
  "processing.headline.default": "Processing meeting",

  // Tree (folders / meetings)
  "tree.autoTagTooltip": "Auto-tag: #{name}",
  "tree.autoTagAria": "Auto-tag: {name}",
  "tree.newFolderInside": "New folder inside",
  "tree.startMeetingInFolder": "Start meeting in folder",
  "tree.deleteFolder": "Delete folder",
  "tree.deleteFolderConfirm":
    'Delete "{name}"? Meetings inside will move up one level.',
  "tree.pinToTop": "Pin to top",
  "tree.unpin": "Unpin",
  "tree.deleteMeetingConfirm":
    'Delete "{name}"? Recording, transcript, and notes will be permanently removed.',
  "tree.deleteMeeting": "Delete meeting",
  "tree.changeAutoTag": "Change auto-tag",
  "tree.setAutoTag": "Set auto-tag",
  "tree.autoTag": "Auto-tag",
  "tree.autoMoveHeading": "Auto-move when tagged with",
  "tree.noTagsYet": "No tags yet — create one from a meeting first.",

  // Pinned section
  "pinned.heading": "Pinned",

  // Calendar events
  "event.join": "Join",

  // Linked event row
  "linkedEvent.unlink": "Unlink",
  "linkedEvent.notLinked": "Not linked to a calendar event",
  "linkedEvent.autoLink": "Auto-link",
  "linkedEvent.dialogTitle": "Link this meeting to a calendar event",
  "linkedEvent.dialogDesc":
    "Showing events within ±24 hours of the recording, ranked by match score. The score considers overlap and title similarity.",
  "linkedEvent.filterPlaceholder": "Filter by title…",
  "linkedEvent.loadingCandidates": "Loading candidates…",
  "linkedEvent.noCandidates":
    "No matching events nearby. Try syncing your calendar.",

  // Tags section
  "tagsSection.show": "Show tags",
  "tagsSection.hide": "Hide tags",
  "tagsSection.newTag": "New tag",
  "tagsSection.clear": "clear",
  "tagsSection.auto": "auto",
  "tagsSection.deleteTag": "Delete tag {name}",
  "tagsSection.tagNamePlaceholder": "tag name",

  // Tag chips
  "tagChips.placeholder": "tag name…",
  "tagChips.autoFromNotes": "Auto-tag from notes",
  "tagChips.remove": "Remove tag {name}",

  // Speakers chip
  "speakersChip.manage": "Manage speakers",
  "speakersChip.needReviewOne": "1 speaker needs review",
  "speakersChip.needReviewMany": "{count} speakers need review",
  "speakersChip.linked": "{linked} of {total} linked to your voice library",

  // Sample audio
  "sample.failed": "Sample failed to load",
  "sample.unavailable": "No sample available",
  "sample.play": "Play sample",

  // Model prompt dialog
  "modelPrompt.title": "Pick a model",
  "modelPrompt.desc":
    "Claude (subscription) is set to ask each time. Pick a model for this {intent} run.",

  // Meeting notification (floating window)
  "notification.startsInMin": "Starts in {count} min",
  "notification.startsInOne": "Starts in 1 min",
  "notification.startingNow": "Starting now",
  "notification.startedAgo": "Started {count} min ago",
  "notification.join": "Join meeting",

  // Sidebar
  "sidebar.resize": "Resize sidebar (current {width}px, min {min}, max {max})",

  // Transcript view
  "transcript.speaker": "Speaker",
  "transcript.jumpTo": "Jump to this moment",
  "transcript.empty.title": "No transcript yet",
  "transcript.empty.body":
    "Run the full pipeline (transcribe + notes), or transcribe only and write notes elsewhere — e.g. via Claude Code over MCP.",

  // Calendar view
  "calendar.empty.list":
    "No events in the next 60 days. Hit the refresh icon to sync.",
  "calendar.past": "Past",
  "calendar.eventOne": "{count} event",
  "calendar.eventMany": "{count} events",
  "calendar.empty.upcoming": "Nothing coming up. Past events are above.",
  "calendar.recordedTooltip": "A Scribe recording is linked to this event",

  // Event popover
  "eventPopover.openNotes": "Open notes",
  "eventPopover.noRecording": "No Scribe recording linked yet.",

  // Anthropic model picker
  "modelPicker.required": "· required",
  "modelPicker.placeholder": "Pick a model…",
  "modelPicker.default": "{model} (default)",

  // Voice tagging panel
  "voicePanel.unknownOne": "{count} unknown voice",
  "voicePanel.unknownMany": "{count} unknown voices",
  "voicePanel.close": "Close speakers panel",
  "voicePanel.empty.noSpeakers":
    "No speakers were detected. Run the diarization step above — if you know how many people spoke, fill the count first for a much cleaner result.",
  "voicePanel.empty.noToken":
    "Add a Hugging Face token in Settings, then re-diarize this meeting to label voices.",
  "voicePanel.searchPlaceholder": "Search or create contact…",
  "voicePanel.assign": "Assign {name}",
  "voicePanel.audioOnly": "Audio sample only",
  "voicePanel.hidePicker": "Hide picker",
  "voicePanel.reassign": "Reassign contact",
  "voicePanel.createContact": "Add “{query}”",
  "voicePanel.notSpeaker": "Not a real speaker",
  "voicePanel.noMatch": "No match for “{query}”.",
  "voicePanel.invitees": "Invitees",
  "voicePanel.recentContacts": "Recent Contacts",

  // Meeting header — flows & speaker prompt dialog
  "header.flow.transcribe.title": "Transcribe meeting",
  "header.flow.transcribe.desc":
    "Pyannote routinely over-counts speakers — set the exact number to lock its clustering. Leave blank to let it estimate.",
  "header.flow.rediarize.title": "Re-diarize speakers",
  "header.flow.rediarize.desc":
    "How many people spoke in this meeting? Re-running with an exact count produces noticeably cleaner clustering. Leave blank to let pyannote estimate.",
  "header.flow.rediarize.confirm": "Re-diarize",
  "header.flow.process.desc":
    "Transcribe + diarize + summarize. Setting the exact speaker count up front gives pyannote a much tighter clustering than its default estimate. Leave blank to let it estimate.",
  "header.flow.process.confirm": "Process",
  "header.dialog.template": "Notes template",
  "header.dialog.templateDefault": "Default",
  "header.dialog.speakerCount": "Number of speakers",
  "header.dialog.detected": "· currently detected: {count}",
  "header.dialog.speakerCountPlaceholder": "e.g. 9",

  // Tasks count
  "tasks.countOne": "{count} task",
  "tasks.countMany": "{count} tasks",
} as const;
