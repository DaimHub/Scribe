import { ipcMain } from "electron";
import { getIndexedNote, listAllActionItems } from "../services/kb-index.js";
import {
  PERSONAL_TASKS_ID,
  archiveDonePersonalTasks,
  updatePersonalTasks,
} from "../services/kb-materialize.js";
import {
  applyDoneTransition,
  applyTaskPatch,
  type NoteActionItem,
  type TaskPatch,
  type TaskStatus,
} from "../services/kb-store.js";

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
    async (
      _e,
      opts: {
        text: string;
        dueAtMs: number | null;
        priority?: number;
        status?: TaskStatus;
      },
    ) => {
      const due = opts.dueAtMs
        ? new Date(opts.dueAtMs).toISOString().slice(0, 10)
        : null;
      await updatePersonalTasks((items) => {
        const item: NoteActionItem = {
          text: opts.text,
          done: false,
          due,
          priority: opts.priority ?? 0,
        };
        // A plain todo stays key-free (legacy shape); doing/done go through
        // the invariant so done would also get its completion stamp.
        if (opts.status && opts.status !== "todo")
          applyDoneTransition(item, { status: opts.status });
        return [...items, item];
      });
      return { ok: true };
    },
  );

  ipcMain.handle(
    "personalTasks:setDone",
    async (_e, index: number, done: boolean) => {
      await updatePersonalTasks((items) => {
        if (items[index]) applyDoneTransition(items[index], { done });
        return items;
      });
      return { ok: true };
    },
  );

  ipcMain.handle(
    "personalTasks:update",
    async (_e, index: number, patch: TaskPatch) => {
      await updatePersonalTasks((items) => {
        if (items[index]) applyTaskPatch(items[index], patch);
        return items;
      });
      return { ok: true };
    },
  );

  ipcMain.handle("personalTasks:delete", async (_e, index: number) => {
    await updatePersonalTasks((items) => items.filter((_, i) => i !== index));
    return { ok: true };
  });

  ipcMain.handle("personalTasks:archiveDone", () =>
    archiveDonePersonalTasks(),
  );

  ipcMain.handle("tasks:listAll", () => listAllActionItems());
}
