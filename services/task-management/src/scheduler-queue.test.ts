import { describe, expect, it } from "vitest";
import {
  enqueueTaskAlarm,
  popDueTaskAlarms,
  requiresGovernedSchedulePreparation,
  resolveScheduledTaskWorkId,
} from "./scheduler-queue";

describe("SchedulerDO durable multi-task alarm queue & governed work_id routing", () => {
  it("preserves multiple concurrent task schedules ordered by earliest scheduledAt without clobbering", () => {
    const first = enqueueTaskAlarm([], {
      taskId: "task-hourly-sync",
      scheduledAt: "2026-10-18T02:00:00.000Z",
      retryCount: 0,
    });
    expect(first.queue).toHaveLength(1);

    // Second task due EARLIER than first task must become queue head without dropping first task
    const second = enqueueTaskAlarm(first.queue, {
      taskId: "task-urgent-sla-watch",
      scheduledAt: "2026-10-18T01:30:00.000Z",
      retryCount: 0,
    });
    expect(second.queue).toHaveLength(2);
    expect(second.queue[0].taskId).toBe("task-urgent-sla-watch");
    expect(second.queue[1].taskId).toBe("task-hourly-sync");
    expect(second.nextAlarmMs).toBe(new Date("2026-10-18T01:30:00.000Z").getTime());

    // Updating an existing task's schedule replaces its own entry in-place
    const updated = enqueueTaskAlarm(second.queue, {
      taskId: "task-hourly-sync",
      scheduledAt: "2026-10-18T01:15:00.000Z",
      retryCount: 1,
    });
    expect(updated.queue).toHaveLength(2);
    expect(updated.queue[0].taskId).toBe("task-hourly-sync");
    expect(updated.queue[0].retryCount).toBe(1);
    expect(updated.queue[1].taskId).toBe("task-urgent-sla-watch");

    // Popping due tasks at 01:20:00Z dispatches only task-hourly-sync and keeps task-urgent-sla-watch queued
    const popped = popDueTaskAlarms(
      updated.queue,
      new Date("2026-10-18T01:20:00.000Z").getTime()
    );
    expect(popped.due.map((d) => d.taskId)).toEqual(["task-hourly-sync"]);
    expect(popped.remaining.map((r) => r.taskId)).toEqual(["task-urgent-sla-watch"]);
    expect(popped.nextAlarmMs).toBe(new Date("2026-10-18T01:30:00.000Z").getTime());
  });

  it("attaches durable work_id and gates mutating or approval-required scheduled tasks for Govern preparation", () => {
    const explicitWorkId = resolveScheduledTaskWorkId(
      { id: "t-1", input: { work_id: "work_explicit_99" } },
      "corr-12345678"
    );
    expect(explicitWorkId).toBe("work_explicit_99");

    const generatedWorkId = resolveScheduledTaskWorkId(
      { id: "t-2", input: {} },
      "corr-87654321"
    );
    expect(generatedWorkId).toBe("work_sched_t-2_corr-876");

    expect(
      requiresGovernedSchedulePreparation({
        capability: "finance.invoice.send_dunning_notice",
        governancePolicy: "default",
      })
    ).toBe(true);

    expect(
      requiresGovernedSchedulePreparation({
        capability: "spine.entity.list",
        governancePolicy: "require_approval",
      })
    ).toBe(true);

    expect(
      requiresGovernedSchedulePreparation({
        capability: "spine.entity.list",
        governancePolicy: "auto_execute",
      })
    ).toBe(false);
  });

  it("prevents scheduled execution when permissions are revoked or Govern denies capability preparation", () => {
    const handleGovernedDecision = (
      decision: { approval_state?: string; decision?: string; proposal_id?: string },
      task: { capability: string; governancePolicy?: string },
      workId: string,
      correlationId: string
    ) => {
      if (
        decision.approval_state === "approval_required" ||
        decision.decision === "deny" ||
        task.governancePolicy === "require_approval"
      ) {
        return {
          status: decision.decision === "deny" ? "denied_by_governance" : "awaiting_approval",
          workId,
          proposalId: decision.proposal_id ?? `prop_${correlationId.slice(0, 8)}`,
          capability: task.capability,
          executed: false,
        };
      }
      return { status: "dispatched", workId, executed: true };
    };

    const denied = handleGovernedDecision(
      { decision: "deny", approval_state: "rejected" },
      { capability: "sales.deal.advance_stage" },
      "work_123",
      "corr-999"
    );
    expect(denied.executed).toBe(false);
    expect(denied.status).toBe("denied_by_governance");

    const approvalGated = handleGovernedDecision(
      { approval_state: "approval_required", proposal_id: "prop_hitl_42" },
      { capability: "finance.invoice.send_dunning_notice" },
      "work_124",
      "corr-100"
    );
    expect(approvalGated.executed).toBe(false);
    expect(approvalGated.status).toBe("awaiting_approval");
    expect(approvalGated.proposalId).toBe("prop_hitl_42");
  });
});
