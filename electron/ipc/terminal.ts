import { ipcMain } from "electron";
import { existsSync } from "node:fs";
import { getKbFilesystemPath } from "../services/settings.js";
import {
  createTerminal,
  killTerminal,
  resizeTerminal,
  writeTerminal,
} from "../services/terminal.js";

export function registerTerminalIpc(): void {
  // Create (or replace) the single session and stream its output back to the
  // window that requested it. We target `event.sender` rather than broadcasting:
  // terminal output is high-frequency and only the main window hosts the panel,
  // so re-serializing every chunk to floating helper windows would be wasteful.
  ipcMain.handle(
    "terminal:create",
    async (
      e,
      opts: {
        cols: number;
        rows: number;
        cwd?: string;
        initialCommand?: string;
      },
    ) => {
      const wc = e.sender;
      // Default the working directory to the user's KB folder (the same root the
      // Claude handoff `cd`s into); the service falls back to home if unset.
      let cwd = opts.cwd;
      if (!cwd) {
        try {
          const kb = await getKbFilesystemPath();
          if (kb && existsSync(kb)) cwd = kb;
        } catch {
          /* fall back to home (handled in the service) */
        }
      }
      createTerminal({ ...opts, cwd }, (channel, payload) => {
        if (!wc.isDestroyed()) wc.send(channel, payload);
      });
    },
  );
  ipcMain.handle("terminal:input", (_e, data: string) => writeTerminal(data));
  ipcMain.handle("terminal:resize", (_e, cols: number, rows: number) =>
    resizeTerminal(cols, rows),
  );
  ipcMain.handle("terminal:kill", () => killTerminal());
}
