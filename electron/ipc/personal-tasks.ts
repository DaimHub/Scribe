import { ipcMain } from "electron";
import { getIndexedNote, listAllActionItems } from "../services/kb-index.js";
import {
  PERSONAL_TASKS_ID,
  updatePersonalTasks,
} from "../services/kb-materialize.js";

/** Personal (loose) tasks + the global task aggregation. Both are file-native:
 *  loose todos live in the `<perso>/Tasks.md` sentinel note; the global list
 *  flattens `action_items` across every indexed note. Identity is positional
 *  (index in the note's action_items array). */
export function registerPersonalTasksIpc(): void {
  ipcMain.handle(
    "personalTasks:list",
    () => getIndexedNote(PERSONAL_TASKS_ID)?.action_items ?? [],
  );

  ipcMain.handle(
    "personalTasks:create",
    async (_e, opts: { text: string; dueAtMs: number | null }) => {
      const due = opts.dueAtMs
        ? new Date(opts.dueAtMs).toISOString().slice(0, 10)
        : null;
      await updatePersonalTasks((items) => [
        ...items,
        { text: opts.text, done: false, due, priority: 0 },
      ]);
      return { ok: true };
    },
  );

  ipcMain.handle(
    "personalTasks:setDone",
    async (_e, index: number, done: boolean) => {
      await updatePersonalTasks((items) => {
        if (items[index]) items[index].done = done;
        return items;
      });
      return { ok: true };
    },
  );

  ipcMain.handle(
    "personalTasks:update",
    async (_e, index: number, text: string, dueAtMs: number | null) => {
      const due = dueAtMs ? new Date(dueAtMs).toISOString().slice(0, 10) : null;
      await updatePersonalTasks((items) => {
        if (items[index]) {
          items[index].text = text;
          items[index].due = due;
        }
        return items;
      });
      return { ok: true };
    },
  );

  ipcMain.handle("personalTasks:delete", async (_e, index: number) => {
    await updatePersonalTasks((items) => items.filter((_, i) => i !== index));
    return { ok: true };
  });

  ipcMain.handle("tasks:listAll", () => listAllActionItems());
}
