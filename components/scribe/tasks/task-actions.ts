"use client";

import { useScribe } from "@/lib/store";
import type { TaskPatch, UnifiedTask } from "@/lib/tasks";

/** Route a task edit to the right store action based on its source. All the
 *  Tasks-page surfaces (board cards, list rows, detail sheet) share this so
 *  personal vs meeting stays a data detail, not a UI fork. */
export function useTaskActions() {
  const updateMeetingTask = useScribe((s) => s.updateMeetingTask);
  const updatePersonalTask = useScribe((s) => s.updatePersonalTask);
  const setMeetingTaskDone = useScribe((s) => s.setMeetingTaskDone);
  const setPersonalTaskDone = useScribe((s) => s.setPersonalTaskDone);
  const deleteMeetingTask = useScribe((s) => s.deleteMeetingTask);
  const deletePersonalTask = useScribe((s) => s.deletePersonalTask);
  const duplicateMeetingTask = useScribe((s) => s.duplicateMeetingTask);
  const selectMeeting = useScribe((s) => s.selectMeeting);
  const setActiveSection = useScribe((s) => s.setActiveSection);

  return {
    update(task: UnifiedTask, patch: TaskPatch): Promise<void> {
      return task.source === "personal"
        ? updatePersonalTask(task.index, patch)
        : updateMeetingTask(task.meetingId!, task.index, patch);
    },
    setDone(task: UnifiedTask, done: boolean): Promise<void> {
      return task.source === "personal"
        ? setPersonalTaskDone(task.index, done)
        : setMeetingTaskDone(task.meetingId!, task.index, done);
    },
    remove(task: UnifiedTask): Promise<void> {
      return task.source === "personal"
        ? deletePersonalTask(task.index)
        : deleteMeetingTask(task.meetingId!, task.index);
    },
    /** Meeting tasks only (personal tasks have no duplicate flow). */
    duplicate(task: UnifiedTask): Promise<void> | undefined {
      if (task.source !== "meeting") return undefined;
      return duplicateMeetingTask(task.meetingId!, task.index);
    },
    openMeeting(task: UnifiedTask): void {
      if (task.source !== "meeting") return;
      setActiveSection("meetings");
      void selectMeeting(task.meetingId!);
    },
  };
}

export type TaskActions = ReturnType<typeof useTaskActions>;
