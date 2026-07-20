# Plan: strip local/remote AI → Claude-only (claude-code CLI + handoff + MCP)

**Date:** 2026-07-09 · **Target branch:** `feat/claude-only-ai` off `main`
**Estimated diff:** net **−1,500+ lines** app code, −4 provider files, −1 native dep. No new features.

## Goal

Scribe keeps recording, **all transcription (WhisperX sidecar, diarization, voice
library — untouched)**, Google Meet transcript ingestion, calendar, the file-native
KB, and templates. All AI note generation goes through Claude only, via the three
paths that already exist:

1. **claude-code provider** (`claude -p` headless CLI, agentMode `"built-in"`) — the in-app "Generate notes" button.
2. **claude-code-handoff** (pre-filled command in embedded terminal / `claude://` deep link) — manual.
3. **MCP server** (`mcp-server/`) — external Claude Code/Desktop reads & writes notes, works app-closed.

Removed: **bundled node-llama-cpp inference, Ollama, OpenAI-compatible, and the
direct Anthropic API provider** (with its via-tool-host agent loop).

> **Decision note — Anthropic API removal.** The direct API provider (490 lines,
> API-key management, adaptive-thinking handling, MCP filesystem tool host) is
> neither "Claude Code externally" nor "MCP", so it goes. If an API-key path is
> ever wanted again, resurrect `electron/services/llm-providers/anthropic.ts` +
> `mcp-client.ts` from the `pre-claude-only` tag (see Rollback).

## Hard constraints (read first)

- **Nothing transcript-related changes.** Do not touch `python/`, `python-venv`,
  `electron/services/python-sidecar.ts`, `whisper*.ts`, recorder, voice library,
  speaker tagging, ffmpeg. If a change strays there, stop.
- **Notes are file-native.** Generation output flows through
  `writeGeneratedNote()` (`kb-materialize.ts`) — this stays exactly as is.
- **IPC spans 5 layers** (service → `ipc/llm.ts` → `main.ts` → `preload.cts` →
  `scribe-global.d.ts`). Removing a channel must remove it from **all** layers,
  including BOTH `ScribeAPI` definitions (the `typeof` in preload AND the
  hand-written interface in `lib/scribe-global.d.ts`).
- **No Prettier** (`npm run format` is forbidden). Match by hand: semicolons,
  double quotes, 2-space indent.
- **`electron/` has no hot-reload** — rebuild + restart Electron to test main-process changes.
- Gate after every workstream: `npm run typecheck` (then `npm run lint`).

## Phase 0 — Preconditions

1. Working tree currently has uncommitted template/Select WIP
   (`meeting-header-dialogs.tsx`, `template-*.tsx`, `claude-code-handoff-dialog.tsx`,
   `ipc/llm.ts`, `preload.cts`, `claude-handoff.ts`, `select.tsx`, 4 dictionaries,
   `scribe-global.d.ts`, `CLAUDE.md`). **Commit/land that first** — the strip must
   start from a clean tree.
2. Tag the baseline: `git tag pre-claude-only` (this is the resurrection point).
3. Branch: `git checkout -b feat/claude-only-ai`.

## Phase A — Main process

### A1. Delete provider modules
- `electron/services/llm-providers/bundled.ts` (409 lines — node-llama-cpp worker host, GGUF model registry/download)
- `electron/services/llm-providers/ollama.ts` (137)
- `electron/services/llm-providers/openai.ts` (160)
- `electron/services/llm-providers/anthropic.ts` (490)
- `electron/llm-worker.cjs` (120 — the llama.cpp child process)
- `electron/services/mcp-client.ts` (`FilesystemMcpClient` — only consumer was the anthropic via-tool-host path; verify with `rg` before deleting)

**Keep** `electron/services/llm-providers/agentic-shared.ts` — `claude-code.ts`
imports `extractToolTarget` / `formatToolCall` / `ToolUseCollector` from it.
After deleting `anthropic.ts`, remove any exports that became unused
(`EMIT_NOTES_TOOL_NAME` if nothing else imports it) — tsc/eslint will flag them.

### A2. `llm-providers/index.ts` — registry
- `getActiveProvider()` switch shrinks to two cases: `"claude-code"`, `"claude-code-handoff"`.
- Delete imports/re-exports of bundled/ollama/openai/anthropic:
  `createBundledProvider`, `disposeCachedLlmModel`, `BUNDLED_LLM_MODELS`,
  `BundledModelNotDownloadedError`, `deleteBundledModel`, `downloadBundledModel`,
  `getBundledModelDef`, `isBundledModelDownloaded`, `DownloadProgress`, `LlmModel`,
  `detectOllama`, `detectOpenAi`, `detectAnthropic` (+ their types).
- Keep: `detectClaudeCode`, `CLAUDE_CODE_MODELS`, `CLAUDE_CODE_ASK_SENTINEL`,
  `LlmProviderConfigError`, provider types.

### A3. `llm-providers/types.ts`
- `LlmProviderInstance.kind` union → `"claude-code" | "claude-code-handoff"`.
- `LlmAgentMode` → `"none" | "built-in"` (drop `"via-tool-host"`).
- Delete `AgentToolHost`, `LlmAgenticGenerateOpts`, `agenticGenerate?` member,
  and the `contextSize` field of `LlmGenerateOpts` (node-llama-cpp-only).
- Prune stale comment references to removed providers (schema mapping, modelOverride).
- Keep `LlmUsage`/`LlmCallUsage` unchanged (claude-code reports them).

### A4. `electron/services/llm.ts` — dispatch
- Remove the `"via-tool-host"` branch of `generateNotes` (the
  `FilesystemMcpClient` spawn/connect/dispose block) and its import.
- Remove `pickContextSize`, `CTX_CANDIDATES`, `CTX_HEADROOM_TOKENS`, and
  `contextSize` from `baseGenOpts`.
- Remove the `disposeCachedLlmModel` re-export (and `LlmModel` re-export).
- Keep: `NOTES_SCHEMA`, prompt builder, language handling, `buildDomainPrimer`
  injection for the `"built-in"` path, tag refresh, action-item mapping,
  `writeGeneratedNote`. The dispatch becomes: `"built-in"` → agent-primed
  `generate()`; anything else → plain `generate()` (only the handoff stub, which throws).

### A5. `electron/services/settings.ts`
- `LlmProvider` union → `"claude-code" | "claude-code-handoff"`.
- `DEFAULT_LLM_PROVIDER` → `"claude-code"`.
- `LLM_PROVIDERS` set → `{"claude-code"}` (handoff stays excluded, same as today).
  **This is the whole migration**: `getLlmProviderConfig()` already coerces any
  persisted out-of-set value (`"bundled"`, `"ollama"`, `"openai"`, `"anthropic"`)
  back to the default on read, and `setLlmProvider()` rejects them. No data migration script.
- Delete: `DEFAULT_BUNDLED_LLM_MODEL`, `DEFAULT_ANTHROPIC_MODEL`, the
  `bundled_model` / `ollama_endpoint` / `ollama_model` / `openai_*` /
  `anthropic_*` fields of `LlmProviderConfig` + `StoredSettings`, and the
  setters `setBundledLlmModel` / `setOllamaConfig` / `setOpenAiConfig` /
  `setAnthropicConfig`, plus `getOpenAiApiKey` / `getAnthropicApiKey` /
  key set/clear functions.
- Keep: `claude_code_model` (+ `"ask"` sentinel), the handoff variant setting,
  KB paths, `getKbFilesystemPath`, ai language, `mcp_allow_writes`.
- Optional hygiene: on settings load, delete any persisted `openai_api_key` /
  `anthropic_api_key` blobs so stale secrets don't linger in `settings.json`.

### A6. `electron/ipc/llm.ts`
Delete these handlers (and only these — the `llm:` namespace also hosts KB/git
channels that stay):

```
llm:listBundledModels   llm:downloadBundledModel   llm:deleteBundledModel
llm:setBundledModel     llm:bundled-download-progress (event)
llm:bundled-download-done (event)
llm:detectOllama        llm:setOllamaConfig
llm:detectOpenAi        llm:setOpenAiConfig   llm:setOpenAiKey   llm:clearOpenAiKey
llm:detectAnthropic     llm:setAnthropicConfig llm:setAnthropicKey llm:clearAnthropicKey
```

Keep: `llm:generate` (with `modelOverride`), `llm:getProviderConfig`,
`llm:setProvider`, `llm:detectClaudeCode`, `llm:listClaudeCodeModels`,
`llm:setClaudeCodeConfig`, `llm:setClaudeCodeHandoffConfig`,
`llm:buildClaudeCommand`, `llm:openClaudeDeepLink`, `llm:getUsageStats`,
and every `llm:*Kb*` channel.

### A7. `electron/main.ts`
- Remove the `disposeCachedLlmModel` import (line ~30) and the quit-hook call (line ~260).

### A8. Build scripts
- `package.json` → `build:electron` loses `&& cp electron/llm-worker.cjs dist-electron/`.

## Phase B — Bridge (preload + types)

`electron/preload.cts` **and** `lib/scribe-global.d.ts` (both must stay in sync):

Remove from `llm`: `setBundledModel`, `listBundledModels`, `downloadBundledModel`,
`deleteBundledModel`, `onBundledDownloadProgress`, `onBundledDownloadDone`,
`setOllamaConfig`, `detectOllama`, `setOpenAiConfig`, `setOpenAiKey`,
`clearOpenAiKey`, `detectOpenAi`, `setAnthropicConfig`, `setAnthropicKey`,
`clearAnthropicKey`, `detectAnthropic`.

Update the `LlmProvider`/provider-config types mirrored in `scribe-global.d.ts`
to the shrunk union and config shape.

## Phase C — Renderer

### C1. `components/scribe/settings-view.tsx` (the big one, ~186 provider references)
- `AiProviderSection` (rendered at `active === "ai"`): remove the bundled /
  ollama / openai / anthropic provider cards, their detect flows, key inputs,
  endpoint inputs. What remains: **Claude Code CLI card** (install status via
  `detectClaudeCode`, model select incl. "Ask each time", KB dir note) and the
  **Handoff card** (variant config). If only one *generating* provider remains,
  keep the provider picker only if handoff still needs selecting; otherwise
  collapse to plain config cards.
- `LlmProviderKind` local type (~line 1393) → shrink to match.
- Delete `components/scribe/bundled-models-list.tsx` and its import/usage.

### C2. `components/scribe/anthropic-model-picker.tsx`
- **Keep the file** — it powers the claude-code model override picker and
  `useAskMode`, consumed by `summary-view.tsx`, `notes-view.tsx`,
  `meeting-header-dialogs.tsx`.
- Strip the `provider === "anthropic"` branch so it renders only for
  `claude-code`. Renaming the file to `claude-model-picker.tsx` is optional
  churn — fine to skip.

### C3. `lib/store.ts`
- Line ~764: default `aiProvider: "bundled" as LlmProvider` → `"claude-code"`
  (and the fallback comment at ~1526).

### C4. Untouched (verify only)
`model-prompt-dialog.tsx` (ask-mode dialog), `template-picker-button.tsx`,
`processing-progress.tsx`, `claude-code-handoff-dialog.tsx`, embedded terminal.

## Phase D — i18n

Remove the now-orphaned keys (bundled model list/download strings, ollama/openai/
anthropic labels, key-input strings) from **all four** dictionaries
(`lib/i18n/dictionaries/{en,fr,es,de}.ts`). Find them by `rg`-ing the key names
deleted from the components; `npm run typecheck` flags any `t()` call left
pointing at a removed key — and lint/manual `rg` for keys no component uses anymore.

## Phase E — Dependencies & packaging

1. `npm uninstall node-llama-cpp` — the big one (native Metal binaries).
2. `npm uninstall nodejs-whisper` — **verify first** it is referenced nowhere but
   `package.json` (recon 2026-07-09: only `package.json`/lockfile — it is NOT the
   transcription engine; WhisperX python sidecar is, and stays).
3. `electron-builder.yml` needs no change (`asarUnpack: "**/*.node"` is generic;
   no llama-specific entries exist).
4. After `npm run dist`, record the DMG size delta in the PR description
   (expect a meaningful drop).

## Phase F — Leftover-data cleanup (optional, recommended)

Downloaded GGUFs live in `<userData>/models/*.gguf` (up to ~7GB for the larger
models). Options: (a) 3-line one-time sweep at startup that `fs.rm`s
`<userData>/models` if present — it's an app-managed, re-downloadable cache, safe
to remove; or (b) skip code and note it in the release notes. Prefer (a) with a
`// ponytail:` comment. Do NOT touch `<userData>/audio`, the DB, or anything else.

## Phase G — MCP parity check (verification, not construction)

Code recon (2026-07-09) shows `mcp-server/src/kb-notes.ts` is already file-native
and its `NoteActionItem` shape matches the app's (`kb-store.ts`) field-for-field
(text/done/assignee/priority/due), with content keys (body/key_points/
action_items/scratchpad) preserved across front-matter refreshes. No MCP code
changes expected. **Run one E2E round-trip to confirm:**

1. Generate notes in-app on a real meeting (claude-code provider).
2. Via MCP (`mcp_allow_writes` on): `add_action_items`, `set_bullets`, `set_summary`.
3. Reload the app → assert nothing was lost (esp. action items) and the `.md`
   front-matter is intact/byte-sane.
4. Repeat step 2 with the app **closed**, then open and verify.

If anything is lost, stop and report — that's the pre-existing "task E" gap
resurfacing, and fixing it becomes priority zero of this project.

## Phase H — Docs

- `CLAUDE.md`: header line 10 ("`node-llama-cpp` or a remote provider" → "Claude
  (claude-code CLI, handoff, or MCP)"), and rewrite the **LLM provider dispatch**
  invariant: modes are now `"none" | "built-in"`; the via-tool-host mode is gone.
- `README.md`: pitch (line ~21 "bundled local LLM"), stack table (~114–115),
  requirements (~125), quick start (~142), provider table (~164–165), credits (~279).

## Verification matrix (after each: rebuild electron + restart)

| # | Check | Expected |
|---|-------|----------|
| 1 | `npm run typecheck` + `npm run lint` | clean |
| 2 | Fresh profile first run | provider = claude-code, AI settings show CLI status |
| 3 | Old profile (was `bundled`/`anthropic`) | silently coerced to claude-code on read |
| 4 | Record → **Process meeting** | transcription/diarization identical to before (MUST be untouched) |
| 5 | Generate notes (claude-code, default model) | notes written to `.md`, usage badge shows `claude-cli · …` |
| 6 | Generate with "Ask each time" | model-prompt dialog appears, override respected |
| 7 | Claude CLI not installed (rename binary temporarily) | generate fails with a clear config error; app fine; handoff + MCP still work |
| 8 | Handoff dialog | command pre-filled in embedded terminal (no auto-enter) + `claude://` button works |
| 9 | Meet import with auto-notes | import succeeds even if generation fails (graceful catch) |
| 10 | Phase-G MCP round-trip | no data loss |
| 11 | Usage stats view | historical runs from removed providers still render (labels are plain strings in `pipeline_json`) |
| 12 | `npm run dist` | packaged app launches; record DMG size delta |

## Rollback

Single revert of the squashed PR. Provider resurrection: `git checkout
pre-claude-only -- electron/services/llm-providers/<file>.ts electron/services/mcp-client.ts`
plus re-adding their registry/IPC/UI wiring from the same tag.

## Out of scope (do not touch)

Transcription stack (python sidecar, WhisperX, pyannote, HF token flow, voice
library, speaker tagging), recorder/audio capture, Meet ingestion internals,
calendar OAuth, KB/git layer, templates system, embedded terminal, MCP server
code, theming, tabs/workspace.
