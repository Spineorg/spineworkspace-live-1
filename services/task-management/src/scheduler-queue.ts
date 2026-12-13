/**
 * Durable Alarm Queue & Governed Scheduled Dispatch Helpers
 *
 * Prevents multi-schedule clobbering on SchedulerDO by maintaining an
 * earliest-due-first queue (`ORDER BY scheduledAt ASC`) across all scheduled
 * tasks for a tenant, and enforces Invariant 9/10/11 (`work_id` + Govern
 * preparation before mutating scheduled capability execution).
 */

import type { AlarmPayload, ScheduledTask } from "./types";

const MUTATING_CAPABILITY_PATTERN =
  /(?:^|[._-])(create|update|delete|remove|send|post|patch|write|mutate|charge|refund|cancel|pause|resume|archive|dunning|escalate|approve|execute)(?:$|[._-])/i;

/**
 * Upsert a task alarm into the ordered queue without overwriting other tasks' schedules.
 * Returns the sorted queue (earliest `scheduledAt` first) and the next alarm timestamp (ms).
 */
export function enqueueTaskAlarm(
  existingQueue: AlarmPayload[],
  incoming: AlarmPayload
): { queue: AlarmPayload[]; nextAlarmMs: number | null } {
  const filtered = existingQueue.filter((item) => item.taskId !== incoming.taskId);
  filtered.push(incoming);
  filtered.sort(
    (a, b) => new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime()
  );
  const nextAlarmMs =
    filtered.length > 0 ? new Date(filtered[0].scheduledAt).getTime() : null;
  return { queue: filtered, nextAlarmMs };
}

/**
 * Pop all due tasks (`scheduledAt <= nowMs`, or the head entry if the alarm fired early)
 * and return both the due entries to dispatch and the remaining queue.
 */
export function popDueTaskAlarms(
  existingQueue: AlarmPayload[],
  nowMs: number = Date.now()
): {
  due: AlarmPayload[];
  remaining: AlarmPayload[];
  nextAlarmMs: number | null;
} {
  if (existingQueue.length === 0) {
    return { due: [], remaining: [], nextAlarmMs: null };
  }

  const sorted = [...existingQueue].sort(
    (a, b) => new Date(a.scheduledAt).getTime() - new Date(b.scheduledAt).getTime()
  );

  const due: AlarmPayload[] = [];
  const remaining: AlarmPayload[] = [];

  for (const item of sorted) {
    const dueMs = new Date(item.scheduledAt).getTime();
    if (dueMs <= nowMs) {
      due.push(item);
    } else {
      remaining.push(item);
    }
  }

  // If Cloudflare alarm fired slightly before wall-clock `scheduledAt`, pop the earliest item
  if (due.length === 0 && remaining.length > 0) {
    due.push(remaining.shift()!);
  }

  const nextAlarmMs =
    remaining.length > 0 ? new Date(remaining[0].scheduledAt).getTime() : null;

  return { due, remaining, nextAlarmMs };
}

/**
 * Resolve or mint a durable `work_id` for a scheduled or event-triggered task execution
 * (Runtime Invariant 11: Work is the durable coordination unit).
 */
export function resolveScheduledTaskWorkId(
  task: Pick<ScheduledTask, "id" | "input">,
  correlationId: string
): string {
  const inputWorkId =
    (typeof task.input?.work_id === "string" && task.input.work_id.trim()) ||
    (typeof task.input?.workId === "string" && task.input.workId.trim());
  if (inputWorkId) return inputWorkId;
  return `work_sched_${task.id}_${correlationId.slice(0, 8)}`;
}

/**
 * Determine whether a scheduled task capability requires Govern preparation
 * (`Govern -> Hermes`) before execution (Runtime Invariants 9 & 10).
 */
export function requiresGovernedSchedulePreparation(
  task: Pick<ScheduledTask, "capability" | "governancePolicy">
): boolean {
  if (
    task.governancePolicy === "require_approval" ||
    task.governancePolicy === "approval_required" ||
    task.governancePolicy === "strict"
  ) {
    return true;
  }
  return MUTATING_CAPABILITY_PATTERN.test(task.capability);
}
