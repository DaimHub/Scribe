import { BrowserWindow, dialog, ipcMain } from "electron";
import {
  buildClaudeDeepLinks,
  buildClaudeHandoff,
  type ClaudeHandoffVariant,
} from "../services/claude-handoff.js";
import { setMeetingTemplate } from "../services/db.js";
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
  resolveInsideKb,
  writeKbFile,
} from "../services/kb-files.js";
import {
  getClaudeHandoffVariant,
  setClaudeCodeHandoffConfig,
} from "../services/settings.js";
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

export function registerLlmIpc(): void {
  // Build a copy-paste command that hands a meeting off to the user's own
  // interactive Claude Code (best-quality notes). Read-only: just generates
  // the string — the actual generation happens in the user's Claude Code.
  ipcMain.handle(
    "llm:buildClaudeCommand",
    async (
      _e,
      args: {
        meetingId: string;
        variant: ClaudeHandoffVariant;
        templateId?: string | null;
      },
    ) => {
      return buildClaudeHandoff(args);
    },
  );

  // Open the Claude desktop app via deep link (claude://code/new) with the
  // handoff prompt prefilled but NOT auto-sent — the user reviews + hits Enter.
  // Needs no accessibility permission.
  ipcMain.handle(
    "llm:openClaudeDeepLink",
    async (_e, args: { meetingId: string; templateId?: string | null }) => {
      try {
        const { desktopUrl } = await buildClaudeDeepLinks({
          meetingId: args.meetingId,
          templateId: args.templateId,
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
    "llm:getHandoffVariant",
    async (): Promise<"cli" | "desktop"> => {
      return getClaudeHandoffVariant();
    },
  );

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
    // Renderer-supplied path; openPath on an arbitrary file can execute it.
    const abs = await resolveInsideKb(filePath);
    if (!abs) return { ok: false, error: "path outside the KB" };
    await shell.openPath(abs);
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

  ipcMain.handle(
    "llm:setClaudeCodeHandoffConfig",
    async (_e, opts: { variant?: ClaudeHandoffVariant }) => {
      await setClaudeCodeHandoffConfig(opts);
      return { ok: true };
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
}
