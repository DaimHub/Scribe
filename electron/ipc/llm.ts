import { BrowserWindow, dialog, ipcMain } from "electron";
import { generateNotes } from "../services/llm.js";
import {
  buildClaudeDeepLinks,
  buildClaudeHandoff,
  type ClaudeHandoffVariant,
} from "../services/claude-handoff.js";
import {
  aggregateUsage,
  setMeetingTemplate,
  setStatus,
} from "../services/db.js";
import { shell } from "electron";
import {
  clearCompanyKb,
  commitKbChanges,
  getCompanyKbStatus,
  kbFileDiff,
  listKbChanges,
  pullCompanyKb,
  pushCompanyKb,
  recentKbActivity,
  setCompanyKbPath,
} from "../services/kb-git.js";
import { broadcastTreeInvalidated } from "../services/broadcast.js";
import {
  listKbEntries,
  listKbTree,
  rebuildKbIndex,
} from "../services/kb-index.js";
import {
  createKbFile,
  createKbFolder,
  deleteKbEntry,
  moveKbEntry,
  readKbFile,
  renameKbEntry,
  writeKbFile,
} from "../services/kb-files.js";
import {
  clearAnthropicApiKey,
  clearOpenAiApiKey,
  getAnthropicApiKey,
  getLlmProviderConfig,
  getOpenAiApiKey,
  setAnthropicApiKey,
  setAnthropicConfig,
  setBundledLlmModel,
  setClaudeCodeConfig,
  setClaudeCodeHandoffConfig,
  setLlmProvider,
  setOllamaConfig,
  setOpenAiApiKey,
  setOpenAiConfig,
  type LlmProvider,
  type LlmProviderConfig,
} from "../services/settings.js";
import {
  BUNDLED_LLM_MODELS,
  CLAUDE_CODE_MODELS,
  deleteBundledModel,
  detectAnthropic,
  detectClaudeCode,
  detectOllama,
  detectOpenAi,
  downloadBundledModel,
  getBundledModelDef,
  isBundledModelDownloaded,
  type LlmModel,
} from "../services/llm-providers/index.js";
import {
  createCustomTemplate,
  deleteTemplate,
  getDefaultTemplateId,
  listTemplates,
  resetTemplate,
  setDefaultTemplate,
  updateTemplate,
  type NotesTemplate,
} from "../services/notes-templates.js";

// In-flight bundled-model downloads, keyed by model id. Tracked here (and
// not inside bundled.ts) so the IPC can refuse parallel triggers and so a
// re-opened Settings panel can resubscribe to whatever's already running.
interface DownloadState {
  downloadedBytes: number;
  totalBytes: number | null;
}
const activeDownloads = new Map<LlmModel, DownloadState>();

function emitDownloadProgress(model: LlmModel, state: DownloadState): void {
  activeDownloads.set(model, state);
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send("llm:bundled-download-progress", { model, ...state });
  }
}

function emitDownloadDone(
  model: LlmModel,
  ok: boolean,
  error?: string,
): void {
  activeDownloads.delete(model);
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send("llm:bundled-download-done", { model, ok, error });
  }
}

export function registerLlmIpc(): void {
  ipcMain.handle(
    "llm:generate",
    async (_e, meetingId: string, opts?: { modelOverride?: string }) => {
      try {
        return await generateNotes({
          meetingId,
          modelOverride: opts?.modelOverride,
        });
      } catch (err) {
        setStatus(meetingId, "error");
        throw err;
      }
    },
  );

  // Build a copy-paste command that hands a meeting off to the user's own
  // interactive Claude Code (best-quality notes). Read-only: just generates
  // the string — the actual generation happens in the user's Claude Code.
  ipcMain.handle(
    "llm:buildClaudeCommand",
    async (
      _e,
      args: { meetingId: string; variant: ClaudeHandoffVariant },
    ) => {
      return buildClaudeHandoff(args);
    },
  );

  // Open the Claude desktop app via deep link (claude://code/new) with the
  // handoff prompt prefilled but NOT auto-sent — the user reviews + hits Enter.
  // Needs no accessibility permission.
  ipcMain.handle(
    "llm:openClaudeDeepLink",
    async (_e, args: { meetingId: string }) => {
      try {
        const { desktopUrl } = await buildClaudeDeepLinks({
          meetingId: args.meetingId,
        });
        await shell.openExternal(desktopUrl);
        return { ok: true as const };
      } catch (err) {
        return {
          ok: false as const,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    },
  );

  // --- Provider configuration ---------------------------------------------

  ipcMain.handle(
    "llm:getProviderConfig",
    async (): Promise<
      LlmProviderConfig & { bundled_models: readonly string[] }
    > => {
      const cfg = await getLlmProviderConfig();
      return { ...cfg, bundled_models: BUNDLED_LLM_MODELS };
    },
  );

  ipcMain.handle("llm:setProvider", async (_e, provider: LlmProvider) => {
    await setLlmProvider(provider);
    return { ok: true };
  });

  ipcMain.handle("llm:setBundledModel", async (_e, model: string) => {
    await setBundledLlmModel(model);
    return { ok: true };
  });

  ipcMain.handle(
    "llm:setOllamaConfig",
    async (_e, opts: { endpoint?: string; model?: string | null }) => {
      await setOllamaConfig(opts);
      return { ok: true };
    },
  );

  ipcMain.handle(
    "llm:setOpenAiConfig",
    async (_e, opts: { endpoint?: string; model?: string | null }) => {
      await setOpenAiConfig(opts);
      return { ok: true };
    },
  );

  ipcMain.handle("llm:setOpenAiKey", async (_e, key: string) => {
    await setOpenAiApiKey(key);
    return { ok: true };
  });

  ipcMain.handle("llm:clearOpenAiKey", async () => {
    await clearOpenAiApiKey();
    return { ok: true };
  });

  ipcMain.handle(
    "llm:setAnthropicConfig",
    async (_e, opts: { endpoint?: string; model?: string | null }) => {
      await setAnthropicConfig(opts);
      return { ok: true };
    },
  );

  ipcMain.handle("llm:setAnthropicKey", async (_e, key: string) => {
    await setAnthropicApiKey(key);
    return { ok: true };
  });

  ipcMain.handle("llm:clearAnthropicKey", async () => {
    await clearAnthropicApiKey();
    return { ok: true };
  });

  // --- Company knowledge base (git-backed) --------------------------------

  ipcMain.handle("llm:getCompanyKbStatus", () => getCompanyKbStatus());

  ipcMain.handle("llm:setCompanyKbPath", async (_e, folderPath: string) => {
    // setCompanyKbPath reopens the DB against the new <kb>/.scribe vault; rebuild
    // the note index so the renderer tree reflects the new workspace's contents.
    const status = await setCompanyKbPath(folderPath);
    await rebuildKbIndex().catch(() => undefined);
    return status;
  });

  ipcMain.handle("llm:clearCompanyKbPath", () => clearCompanyKb());

  // Native folder picker for choosing the KB folder. Returns the chosen
  // absolute path (or null on cancel); the renderer chains setCompanyKbPath.
  ipcMain.handle("llm:pickKbFolder", async () => {
    const win =
      BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
    const opts: Electron.OpenDialogOptions = {
      properties: ["openDirectory", "createDirectory"],
    };
    const res = win
      ? await dialog.showOpenDialog(win, opts)
      : await dialog.showOpenDialog(opts);
    return res.canceled || !res.filePaths[0] ? null : res.filePaths[0];
  });

  ipcMain.handle("llm:listKbEntries", () => listKbEntries());

  ipcMain.handle("llm:listKbTree", () => listKbTree());

  ipcMain.handle("llm:recentKbCommits", () => recentKbActivity());

  // --- Source control: explicit, guard-railed git writes ------------------
  ipcMain.handle("llm:listKbChanges", () => listKbChanges());
  ipcMain.handle("llm:kbFileDiff", (_e, relPath: string) => kbFileDiff(relPath));
  ipcMain.handle(
    "llm:commitKb",
    async (_e, relPaths: string[], message: string) => {
      const res = await commitKbChanges(relPaths, message);
      // A commit flips files from changed → clean; tell every window's
      // git-status consumers (badges, change counts, status card) to refetch.
      // Without this the diff badges linger until the next pull/reindex.
      if (res.ok) broadcastTreeInvalidated();
      return res;
    },
  );
  ipcMain.handle("llm:pushKb", async () => {
    const res = await pushCompanyKb();
    // Push changes the ahead/behind counts the status card shows — refresh.
    if (res.ok) broadcastTreeInvalidated();
    return res;
  });
  ipcMain.handle("llm:pullKb", async () => {
    const res = await pullCompanyKb();
    // A successful pull mutates .md files on disk (teammates' edits) — reindex
    // so the app reflects them immediately (the watcher would catch up anyway).
    if (res.ok) await rebuildKbIndex().catch(() => undefined);
    return res;
  });

  ipcMain.handle("llm:openKbFile", async (_e, filePath: string) => {
    await shell.openPath(filePath);
    return { ok: true };
  });

  ipcMain.handle("llm:readKbFile", (_e, filePath: string) =>
    readKbFile(filePath),
  );
  ipcMain.handle(
    "llm:writeKbFile",
    (_e, filePath: string, content: string) => writeKbFile(filePath, content),
  );
  ipcMain.handle("llm:createKbFolder", (_e, parent: string, name: string) =>
    createKbFolder(parent, name),
  );
  ipcMain.handle("llm:createKbFile", (_e, parent: string, name: string) =>
    createKbFile(parent, name),
  );
  ipcMain.handle(
    "llm:renameKbEntry",
    (_e, filePath: string, newName: string) => renameKbEntry(filePath, newName),
  );
  ipcMain.handle(
    "llm:moveKbEntry",
    (_e, filePath: string, destDir: string) => moveKbEntry(filePath, destDir),
  );
  ipcMain.handle("llm:deleteKbEntry", (_e, filePath: string) =>
    deleteKbEntry(filePath),
  );

  // --- Provider detection (live probes) -----------------------------------

  ipcMain.handle("llm:detectOllama", async (_e, endpoint?: string) => {
    const cfg = await getLlmProviderConfig();
    return detectOllama(endpoint || cfg.ollama_endpoint);
  });

  ipcMain.handle(
    "llm:detectOpenAi",
    async (
      _e,
      override?: { endpoint?: string; apiKey?: string | null },
    ) => {
      const cfg = await getLlmProviderConfig();
      const endpoint = override?.endpoint || cfg.openai_endpoint;
      // If the user typed a key in the test field, use that; otherwise fall
      // back to the stored key so the existing-key Test button works without
      // re-entry.
      const apiKey =
        override?.apiKey !== undefined
          ? override.apiKey
          : await getOpenAiApiKey();
      return detectOpenAi({ endpoint, apiKey });
    },
  );

  ipcMain.handle(
    "llm:detectAnthropic",
    async (
      _e,
      override?: { endpoint?: string; apiKey?: string | null },
    ) => {
      const cfg = await getLlmProviderConfig();
      const endpoint = override?.endpoint || cfg.anthropic_endpoint;
      const apiKey =
        override?.apiKey !== undefined
          ? override.apiKey
          : await getAnthropicApiKey();
      return detectAnthropic({ endpoint, apiKey });
    },
  );

  ipcMain.handle("llm:detectClaudeCode", async () => detectClaudeCode());

  ipcMain.handle(
    "llm:setClaudeCodeConfig",
    async (_e, opts: { model?: string }) => {
      await setClaudeCodeConfig(opts);
      return { ok: true };
    },
  );

  ipcMain.handle("llm:listClaudeCodeModels", async () => [
    ...CLAUDE_CODE_MODELS,
  ]);

  ipcMain.handle(
    "llm:setClaudeCodeHandoffConfig",
    async (_e, opts: { variant?: ClaudeHandoffVariant }) => {
      await setClaudeCodeHandoffConfig(opts);
      return { ok: true };
    },
  );

  ipcMain.handle(
    "llm:getUsageStats",
    async (
      _e,
      filter?: { billingKind?: "subscription" | "metered" },
    ) => {
      return aggregateUsage(filter);
    },
  );

  // --- Notes templates ----------------------------------------------------

  ipcMain.handle(
    "templates:list",
    async (): Promise<{ templates: NotesTemplate[]; defaultId: string }> => {
      const [templates, defaultId] = await Promise.all([
        listTemplates(),
        getDefaultTemplateId(),
      ]);
      return { templates, defaultId };
    },
  );

  ipcMain.handle(
    "templates:create",
    async (
      _e,
      opts: { name: string; instructions: string },
    ): Promise<NotesTemplate> => {
      return createCustomTemplate(opts);
    },
  );

  ipcMain.handle(
    "templates:update",
    async (
      _e,
      args: {
        id: string;
        patch: { name?: string; instructions?: string };
      },
    ): Promise<NotesTemplate> => {
      return updateTemplate(args.id, args.patch);
    },
  );

  ipcMain.handle("templates:delete", async (_e, id: string) => {
    await deleteTemplate(id);
    return { ok: true };
  });

  ipcMain.handle(
    "templates:reset",
    async (_e, id: string): Promise<NotesTemplate> => {
      return resetTemplate(id);
    },
  );

  ipcMain.handle("templates:setDefault", async (_e, id: string) => {
    await setDefaultTemplate(id);
    return { ok: true };
  });

  ipcMain.handle(
    "templates:setMeetingTemplate",
    (_e, args: { meetingId: string; templateId: string | null }) => {
      setMeetingTemplate(args.meetingId, args.templateId);
      return { ok: true };
    },
  );

  // --- Bundled model downloads --------------------------------------------

  ipcMain.handle(
    "llm:listBundledModels",
    async (): Promise<
      Array<{
        id: LlmModel;
        displayName: string;
        approxSizeMb: number;
        downloaded: boolean;
        /** Echoes any in-flight download so a re-opened Settings panel can
         *  immediately pick up the progress bar. */
        downloading?: { downloadedBytes: number; totalBytes: number | null };
      }>
    > => {
      const results = await Promise.all(
        BUNDLED_LLM_MODELS.map(async (id) => {
          const def = getBundledModelDef(id);
          const downloaded = await isBundledModelDownloaded(id);
          const active = activeDownloads.get(id);
          return {
            id,
            displayName: def.displayName,
            approxSizeMb: def.approxSizeMb,
            downloaded,
            downloading: active ? { ...active } : undefined,
          };
        }),
      );
      return results;
    },
  );

  ipcMain.handle("llm:downloadBundledModel", async (_e, model: LlmModel) => {
    if (!BUNDLED_LLM_MODELS.includes(model)) {
      throw new Error(`Unknown bundled model: ${model}`);
    }
    if (activeDownloads.has(model)) {
      // Already downloading — return success so the UI just resubscribes.
      return { ok: true, alreadyRunning: true };
    }
    emitDownloadProgress(model, { downloadedBytes: 0, totalBytes: null });
    try {
      await downloadBundledModel(model, (p) =>
        emitDownloadProgress(model, {
          downloadedBytes: p.downloadedBytes,
          totalBytes: p.totalBytes,
        }),
      );
      emitDownloadDone(model, true);
      return { ok: true, alreadyRunning: false };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      emitDownloadDone(model, false, message);
      throw err;
    }
  });

  ipcMain.handle("llm:deleteBundledModel", async (_e, model: LlmModel) => {
    if (!BUNDLED_LLM_MODELS.includes(model)) {
      throw new Error(`Unknown bundled model: ${model}`);
    }
    // Refusing mid-download keeps us from unlinking a file the streaming
    // pipeline is still writing to.
    if (activeDownloads.has(model)) {
      throw new Error(
        `Cannot delete ${model} while a download is in progress.`,
      );
    }
    await deleteBundledModel(model);
    return { ok: true };
  });
}
