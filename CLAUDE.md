# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

# Scribe

Local-first desktop app (Electron + Next.js) that **records, transcribes,
diarizes, and summarizes meetings**. Transcription and diarization run on-device
via WhisperX (Python sidecar); SQLite holds app state and Markdown files (a local
Obsidian-style vault) hold meeting notes. The app never runs an LLM itself —
summaries are generated **externally** by the user's own Claude Code via the
copy-command handoff (`electron/services/claude-handoff.ts` builds the command),
or directly through the scribe MCP server. Google Calendar auto-links recordings
to events.

## Commands

```bash
npm run dev          # build electron, then run Next (:3000) + Electron together
npm run dev:next     # renderer only, in a plain browser — UI/design work (see below)
npm run typecheck    # tsc --noEmit — the primary gate; run after any change
npm run lint         # eslint (flat config: eslint.config.mjs)
npm run build        # Next static export → out/ + electron tsc + MCP bundle
npm run dist         # package the unsigned macOS arm64 DMG into release/
npm run release      # bootstrap:python + dist + install to /Applications
npm run bootstrap:python   # (re)create python-venv/ from python/requirements.txt
```

`npm run typecheck` is the cheapest way to catch type drift across the
main/renderer boundary — run it after every change. **There is no automated test
suite**; verify behavior by running the app.

### Browser dev (UI work)

The renderer runs at `http://localhost:3000` in an ordinary browser — handy for
design iteration and for agents driving a browser (`.claude/launch.json` exposes
it as **scribe-web**). A browser has no Electron preload, so
`lib/scribe-dev-bridge.ts` installs `window.scribe` itself, picking one of two
transports at boot (watch the console banner to see which):

- **Real data** — if `npm run dev` is also running,
  `electron/services/dev-bridge.ts` serves the actual ipcMain handlers over
  loopback HTTP (`127.0.0.1:3131`). Real SQLite, real KB, real git.
- **Fixtures** — otherwise (`npm run dev:next` alone), `lib/scribe-browser-mock.ts`
  answers: reads return fixtures, writes are no-ops. Edit the fixtures there to
  design states that are a pain to reproduce for real (empty lists, the KB soft
  gate, long titles).

**Never works in a browser**, either way: recording (system audio needs
Electron's `desktopCapturer` + the macOS Screen Recording grant), floating
windows, OS integration (open-in-Obsidian, native folder picker, zoom), and the
embedded terminal (denied by the bridge on purpose — `node-pty` is arbitrary
command execution). Behaviour changes must still be verified in `npm run dev`.

Both halves are dev-only: the renderer shim self-disables under Electron
(preload already defined `window.scribe`) and is dropped from the production
bundle; the bridge only starts when `!app.isPackaged`. Its security rests on a
strict Origin allow-list — read the security note in `dev-bridge.ts` before
touching it.

> Do NOT run `npm run build` / `build:next` while the dev server is up — the
> production export wipes `out/`, which is where `next dev` keeps its manifests,
> and the dev server dies with `ENOENT .../out/dev/...`. Restart it after a build.

> **Do NOT run `npm run format`.** `.prettierrc` is set to `semi: false`, but the
> entire codebase is written *with* semicolons — running Prettier would rewrite
> every file into a massive spurious diff. Match the surrounding style by hand
> (semicolons, double quotes, 2-space indent).

## Architecture

Three runtimes, plus a standalone MCP process:
- **Main process** (`electron/`) — owns SQLite, the recorder, the Python
  sidecar, calendar OAuth, and the Claude handoff command builder.
- **Renderer** (`app/` Next.js app-router, statically exported to `out/`;
  `components/`, `lib/`) — UI only. **Never imports from `electron/`** — it
  reaches the main process exclusively through `window.scribe.*`.
- **Python sidecar** (`python/whisperx_runner.py`) — transcription + diarization,
  spawned and managed by `electron/services/python-sidecar.ts`.
- **MCP server** (`mcp-server/`) — a *separate* Node process bundled to
  `mcp-server/dist/mcp-server.mjs` (via `build:mcp`), launched by external MCP
  clients (Claude Code/Desktop), not by the app. It reads SQLite directly and
  edits the same KB note files the app does (see Data model). Read tools are
  always available; write tools are gated by the `mcp_allow_writes` setting.

Where things live:
- `electron/main.ts` — bootstrap, BrowserWindow creation, IPC registration
- `electron/preload.cts` — contextBridge exposing the `window.scribe` API
- `electron/ipc/*.ts` — one file per domain, `ipcMain.handle` registrations
- `electron/services/*.ts` — pure logic (db, recorder, whisper, claude-handoff, calendar)
- `electron/services/kb-*.ts`, `vault-*.ts` — the knowledge-base layer: parse/write/
  index the `.md` note files, git versioning, and DB→file materialization
- `lib/scribe-global.d.ts` — the renderer-facing type for `window.scribe`
- `lib/store.ts` — zustand store; sole owner of recording lifecycle in the renderer
- `mcp-server/src/{index,db,kb-notes}.ts` — the MCP server; `kb-notes.ts`
  deliberately mirrors `kb-store.ts`/`kb-materialize.ts`

## Data model — where state lives

Meeting **notes are file-native**, which is not obvious from the SQLite schema:
- **Notes live as Markdown** in the user's knowledge-base (KB) folder — a local,
  git-versioned, Obsidian-style vault. Narrative sections (summary, key points,
  decisions) are the Markdown body; **action items and the scratchpad live in the
  YAML front-matter**; loose personal todos live in `<perso>/Tasks.md`. `company`
  vs `personal` just means which folder/repo a note sits in; `<kb>/perso` is
  always gitignored. Design doc: `docs/file-native-kb.md`.
- **SQLite owns everything else**: transcript segments, audio paths, speakers /
  voice library, calendar links, settings, and meeting metadata. It still has
  legacy `summary_json`/`bullets_json`/`scratchpad` columns, but they are
  **non-authoritative** (slated for removal) — ignore them.

## Key invariants — read before editing these areas

- **IPC spans 5 layers.** Adding a `window.scribe.*` method touches service →
  `electron/ipc/<domain>.ts` → `electron/main.ts` (new domain only) →
  `electron/preload.cts` → `lib/scribe-global.d.ts`, and the channel string +
  args + types must match across all of them. Use the **`/new-ipc-channel`**
  skill — it has the templates and the sync rules. Note the trap: there are two
  `ScribeAPI` definitions (a `typeof` in preload and the hand-written interface
  in the `.d.ts`); the renderer uses the hand-written one, so keep both current.

- **Notes are file-native; the DB note columns are dead.** Read and write note
  content (summary, key points, action items, scratchpad) through the KB layer
  (`electron/services/kb-store.ts` + `kb-materialize.ts`), never the legacy
  `summary_json`/`bullets_json`/`scratchpad` columns. The **MCP server**
  (`mcp-server/src/kb-notes.ts`) is a deliberate mirror that edits the same files
  — any change to note format, filename, or path must land in BOTH writers, or
  they corrupt each other's output (the MCP path runs even when the app is closed).

- **No in-app note generation — the app never spawns an LLM.** It records and
  transcribes; notes (summary, key points, action items) are generated
  **externally**. The user runs the copy-command handoff
  (`electron/services/claude-handoff.ts` builds the command) in their own Claude
  Code / desktop, or edits the note directly through the scribe MCP server — both
  paths write the `.md` via the KB layer / its MCP mirror, not any app-side model
  call. There is no provider / `agentMode` / `generate()` dispatch anymore; only
  the handoff variant (`cli` / `desktop`) config survives.

- **Stopping a recording must NOT auto-trigger processing.** `stopRecording()`
  only flushes audio, runs calendar auto-link, and refreshes the tree/selection.
  The user starts transcription manually via the **Process meeting** button.
  Don't chain `processMeeting()`/`transcribe()`/`generate()` after stop.

- **Null-speaker chips stay non-editable.** Segments with `speaker_id === null`
  render a generic, non-clickable "Speaker" chip (`editable={!!seg.speaker_id}`).
  Don't add per-segment manual assignment. The supported tagging path is the
  header **Tag voices** panel; if diarization produced no speakers the fix is
  configure HF token → re-process, not segment-by-segment labelling.

- **Audio capture lives only in the main window's renderer.** The MediaStream is
  owned there; frames flow renderer → main → WavWriter via `audio:frames`.
  Floating windows (mini-recorder) observe state over IPC and forward actions
  back — they never open a parallel capture.

- **Cross-window DB changes use the broadcast pattern.** When main mutates DB
  state, send an invalidation ping (e.g. `broadcastTreeInvalidated()` in
  `electron/services/broadcast.ts`); renderers listen and refetch. Broadcasts
  carry no payload.

- **Static export routing.** Routes are distinct `app/<route>/page.tsx` files
  exported to separate `index.html`s (no hash routes). Dev loads
  `http://localhost:3000/...`; prod `loadFile`s from `out/`.

## Conventions

- **`electron/` has no hot-reload.** `npm run dev` hot-reloads the renderer only.
  After editing anything in `electron/` (services, `ipc/`, `preload.cts`,
  `main.ts`) you must rebuild + restart Electron — otherwise the renderer reloads
  against a **stale bridge** and your IPC change silently appears to do nothing.
- TypeScript everywhere. **NodeNext ESM in `electron/`** means relative imports
  need the `.js` extension (e.g. `import { x } from "../services/db.js"`); the
  renderer (`app/`, `components/`, `lib/`) is bundler-resolved — no `.js` suffix.
- **SQLite is Node's built-in `node:sqlite`** (`DatabaseSync`, synchronous API),
  not better-sqlite3/sql.js — there's no native module to rebuild.
- User-facing strings live in `lib/i18n/dictionaries/{en,fr,es,de}.ts` — add the
  key to all four; don't hardcode UI text.
- Formatting is by hand, not Prettier (see the Commands warning): semicolons,
  double quotes, 2-space indent. `cn`/`cva` are the Tailwind class helpers.
- Keep `electron/services/*` logic electron-free where it could be unit-tested.
