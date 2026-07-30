import { ipcMain } from "electron";
import { rm } from "node:fs/promises";
import {
  deleteMeeting,
  getCalendarEventForMeeting,
  countTranscriptSegments,
  getMeeting,
  listMeetings,
  listSpeakers,
  listTranscript,
  setMeetingFolder,
  setMeetingVisibility,
  setStatus,
  setTitle,
  upsertSpeaker,
  type MeetingRow,
} from "../services/db.js";
import {
  materializeMeeting,
  setNoteBody,
  updateActionItems,
  updateNoteScratchpad,
} from "../services/kb-materialize.js";
import {
  getIndexedNote,
  getNoteLocation,
  removeIndexedNote,
} from "../services/kb-index.js";
import { noteHistory } from "../services/kb-git.js";
import {
  applyDoneTransition,
  applyTaskPatch,
  deriveStatus,
  type TaskPatch,
} from "../services/kb-store.js";
import { broadcastTreeInvalidated } from "../services/broadcast.js";
import { meetingMediaDir } from "../services/vault-paths.js";

export function registerMeetingsIpc(): void {
  ipcMain.handle("meetings:list", () => listMeetings());

  ipcMain.handle("meetings:get", (_e, id: string) => {
    const meeting = getMeeting(id);
    if (!meeting) return null;
    return {
      meeting,
      transcript: listTranscript(id),
      speakers: listSpeakers(id),
      linkedEvent: getCalendarEventForMeeting(id),
      // File-native note (the canonical source for summary, key points, action
      // items, and scratchpad). Null for meetings with no note file yet.
      note: getIndexedNote(id),
    };
  });

  // Light variant for background refreshes: everything meetings:get returns
  // except the transcript rows (which can be 10k+), plus a segment count the
  // renderer compares to decide whether the full transcript needs refetching.
  ipcMain.handle("meetings:getMeta", (_e, id: string) => {
    const meeting = getMeeting(id);
    if (!meeting) return null;
    return {
      meeting,
      transcriptCount: countTranscriptSegments(id),
      speakers: listSpeakers(id),
      linkedEvent: getCalendarEventForMeeting(id),
      note: getIndexedNote(id),
    };
  });

  ipcMain.handle(
    "meetings:setTitle",
    (_e, id: string, title: string): MeetingRow | null => {
      setTitle(id, title);
      return getMeeting(id);
    },
  );

  ipcMain.handle(
    "meetings:setStatus",
    (_e, id: string, status: MeetingRow["status"]): MeetingRow | null => {
      setStatus(id, status);
      return getMeeting(id);
    },
  );

  ipcMain.handle(
    "meetings:setScratchpad",
    async (_e, id: string, text: string): Promise<{ ok: boolean }> => {
      await updateNoteScratchpad(id, text);
      return { ok: true };
    },
  );

  ipcMain.handle(
    "meetings:setVisibility",
    async (_e, id: string, visibility: "company" | "personal") => {
      setMeetingVisibility(id, visibility);
      // Re-materialize so the note file moves to the right repo (company/ ↔
      // private/) and the change is committed.
      await materializeMeeting(id).catch((e) =>
        console.warn("[kb] setVisibility materialize failed:", e),
      );
      return { ok: true };
    },
  );

  // File a meeting note under a KB folder (drag-to-move in the sidebar tree).
  // Sets visibility + kb_folder atomically, then re-materializes so the .md
  // moves to the new folder and the stale copy is cleaned up.
  ipcMain.handle(
    "meetings:setFolder",
    async (
      _e,
      id: string,
      visibility: "company" | "personal",
      kbFolder: string | null,
    ) => {
      setMeetingFolder(id, visibility, kbFolder);
      await materializeMeeting(id).catch((e) =>
        console.warn("[kb] setFolder materialize failed:", e),
      );
      // Broadcast only now — after the .md is relocated and kb_notes.abs_path is
      // re-stamped — so the doc-tree rebuilds its skip-set against the fresh
      // index and never momentarily double-lists the note as a phantom doc.
      // (materializeMeeting also pings when it actually moves a file, but it
      // can early-return without one; this guarantees exactly one refresh.)
      broadcastTreeInvalidated();
      return { ok: true };
    },
  );

  ipcMain.handle("meetings:getNoteHistory", (_e, id: string) => {
    const loc = getNoteLocation(id);
    if (!loc) return [];
    return noteHistory(loc.repo, loc.absPath);
  });

  ipcMain.handle(
    "meetings:setNoteBody",
    async (_e, id: string, body: string) => {
      const ok = await setNoteBody(id, body);
      return { ok };
    },
  );

  ipcMain.handle("meetings:delete", async (_e, id: string) => {
    const meeting = getMeeting(id);
    // Capture the note's file location BEFORE removing the DB/index rows.
    const note = getNoteLocation(id);
    deleteMeeting(id);
    if (meeting) {
      const dir = meetingMediaDir(id);
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
    // Remove the materialized note file + its stale index row so the sidebar
    // doesn't keep listing it as an orphan. Company notes are git-tracked, so
    // the deletion surfaces in the versioning panel for the user to commit.
    if (note) {
      await rm(note.absPath, { force: true }).catch(() => undefined);
      removeIndexedNote(id);
      broadcastTreeInvalidated();
    }
    return { ok: true };
  });

  ipcMain.handle(
    "speakers:rename",
    (_e, meetingId: string, speakerId: string, displayName: string) => {
      upsertSpeaker(meetingId, speakerId, displayName);
      return { ok: true };
    },
  );

  ipcMain.handle(
    "tasks:list",
    (_e, meetingId: string) => getIndexedNote(meetingId)?.action_items ?? [],
  );

  ipcMain.handle(
    "tasks:setDone",
    async (_e, meetingId: string, index: number, done: boolean) => {
      await updateActionItems(meetingId, (items) => {
        if (items[index]) applyDoneTransition(items[index], { done });
        return items;
      });
      return { ok: true };
    },
  );

  ipcMain.handle(
    "tasks:add",
    async (_e, meetingId: string, text: string, assignee: string | null) => {
      await updateActionItems(meetingId, (items) => [
        ...items,
        {
          text,
          done: false,
          assignee: assignee ?? null,
          priority: 0,
          due: null,
        },
      ]);
      return { ok: true };
    },
  );

  ipcMain.handle(
    "tasks:duplicate",
    async (_e, meetingId: string, index: number) => {
      await updateActionItems(meetingId, (items) => {
        const it = items[index];
        if (it) {
          // A duplicated done task restarts its life: back to "À faire",
          // completion stamp cleared. Everything else is kept. Guard on the
          // EFFECTIVE status (deriveStatus) — hand-edited files can carry
          // status: done with a stale done flag.
          const copy = { ...it };
          if (deriveStatus(copy) === "done")
            applyDoneTransition(copy, { status: "todo" });
          items.splice(index + 1, 0, copy);
        }
        return items;
      });
      return { ok: true };
    },
  );

  ipcMain.handle(
    "tasks:delete",
    async (_e, meetingId: string, index: number) => {
      await updateActionItems(meetingId, (items) =>
        items.filter((_, i) => i !== index),
      );
      return { ok: true };
    },
  );

  ipcMain.handle(
    "tasks:setPriority",
    async (_e, meetingId: string, index: number, priority: number) => {
      await updateActionItems(meetingId, (items) => {
        if (items[index]) items[index].priority = priority;
        return items;
      });
      return { ok: true };
    },
  );

  ipcMain.handle(
    "tasks:setDueDate",
    async (_e, meetingId: string, index: number, dueAtMs: number | null) => {
      const due = dueAtMs ? new Date(dueAtMs).toISOString().slice(0, 10) : null;
      await updateActionItems(meetingId, (items) => {
        if (items[index]) items[index].due = due;
        return items;
      });
      return { ok: true };
    },
  );

  ipcMain.handle(
    "tasks:setAssignee",
    async (_e, meetingId: string, index: number, name: string | null) => {
      await updateActionItems(meetingId, (items) => {
        if (items[index]) items[index].assignee = name ?? null;
        return items;
      });
      return { ok: true };
    },
  );

  ipcMain.handle(
    "tasks:updateText",
    async (_e, meetingId: string, index: number, text: string) => {
      await updateActionItems(meetingId, (items) => {
        if (items[index]) items[index].text = text;
        return items;
      });
      return { ok: true };
    },
  );

  ipcMain.handle(
    "tasks:update",
    async (_e, meetingId: string, index: number, patch: TaskPatch) => {
      await updateActionItems(meetingId, (items) => {
        if (items[index]) applyTaskPatch(items[index], patch);
        return items;
      });
      return { ok: true };
    },
  );
}
