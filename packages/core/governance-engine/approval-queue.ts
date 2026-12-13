/**
 * Approval Queue & Notification System
 * Manages pending approvals and notifies approvers
 */

import { ApprovalRequest, ApprovalStatus } from "./types";

export type NotificationChannel = "email" | "slack" | "in_app";

export interface Notification {
  id: string;
  recipientId: string;
  channel: NotificationChannel;
  subject: string;
  body: string;
  actionUrl?: string;
  status: "pending" | "sent" | "failed";
  createdAt: number;
  sentAt?: number;
}

export class ApprovalQueue {
  private queue: ApprovalRequest[] = [];
  private notifications: Map<string, Notification[]> = new Map();

  /**
   * Enqueue an approval request
   */
  enqueue(request: ApprovalRequest): void {
    this.queue.push(request);
    this.notifyApprovers(request);
  }

  /**
   * Get approvals pending for a user
   */
  getPendingForUser(userId: string): ApprovalRequest[] {
    return this.queue.filter(
      (r) =>
        r.status === "pending" &&
        r.steps.some((step) =>
          step.assignedApprovers.some((a) => a.approverId === userId && a.status === "pending")
        )
    );
  }

  /**
   * Get approvals by status
   */
  getByStatus(status: ApprovalStatus): ApprovalRequest[] {
    return this.queue.filter((r) => r.status === status);
  }

  /**
   * Complete an approval (approve or reject)
   */
  completeApproval(requestId: string, status: "approved" | "rejected"): boolean {
    const req = this.queue.find((r) => r.id === requestId);
    if (!req) return false;

    req.status = status === "approved" ? "approved" : "rejected";
    req.updatedAt = Date.now();
    req.completedAt = Date.now();

    // Notify requester of outcome
    this.notifyRequester(req);

    return true;
  }

  /**
   * Notify approvers about pending approval
   */
  private notifyApprovers(request: ApprovalRequest): void {
    const approvers = new Set<string>();
    request.steps.forEach((step) => {
      step.assignedApprovers.forEach((a) => {
        if (a.status === "pending") {
          approvers.add(a.approverId);
        }
      });
    });

    approvers.forEach((approverId) => {
      this.sendNotification({
        id: `notif_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
        recipientId: approverId,
        channel: "in_app",
        subject: `Approval Needed: ${request.capabilityName}`,
        body: `${request.requesterRole} is requesting approval for: ${request.capabilityName}`,
        actionUrl: `/approvals/${request.id}`,
        status: "pending",
        createdAt: Date.now(),
      });
    });
  }

  /**
   * Notify requester of approval outcome
   */
  private notifyRequester(request: ApprovalRequest): void {
    const outcomeText = request.status === "approved" ? "approved" : "rejected";
    const outcomeIcon = request.status === "approved" ? "✓" : "✗";

    this.sendNotification({
      id: `notif_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
      recipientId: request.requesterId,
      channel: "in_app",
      subject: `Your request ${outcomeIcon} ${request.capabilityName} has been ${outcomeText}`,
      body: request.rejectReason
        ? `Your request was ${outcomeText} with reason: ${request.rejectReason}`
        : `Your request was ${outcomeText}. It will now proceed to execution.`,
      actionUrl: `/approvals/${request.id}`,
      status: "pending",
      createdAt: Date.now(),
    });
  }

  /**
   * Send a notification
   */
  private sendNotification(notification: Notification): void {
    if (!this.notifications.has(notification.recipientId)) {
      this.notifications.set(notification.recipientId, []);
    }

    this.notifications.get(notification.recipientId)!.push(notification);

    // In real implementation:
    // - Send via configured channel (Slack, email, etc.)
    // - Handle failures with retry logic
    // - Track delivery status
  }

  /**
   * Get notifications for a user
   */
  getNotifications(userId: string, unreadOnly: boolean = false): Notification[] {
    const notifs = this.notifications.get(userId) || [];
    return unreadOnly ? notifs.filter((n) => n.status === "pending") : notifs;
  }

  /**
   * Mark notification as read
   */
  markNotificationAsRead(notificationId: string): boolean {
    for (const notifs of this.notifications.values()) {
      const notif = notifs.find((n) => n.id === notificationId);
      if (notif) {
        notif.status = "sent";
        return true;
      }
    }
    return false;
  }

  /**
   * Get statistics
   */
  getStats() {
    return {
      totalPending: this.queue.filter((r) => r.status === "pending").length,
      totalApproved: this.queue.filter((r) => r.status === "approved").length,
      totalRejected: this.queue.filter((r) => r.status === "rejected").length,
      avgApprovalTimeMs: this.calculateAvgApprovalTime(),
      overdueCount: this.queue.filter((r) => r.status === "pending" && r.expiresAt < Date.now())
        .length,
    };
  }

  /**
   * Calculate average approval time
   */
  private calculateAvgApprovalTime(): number {
    const completed = this.queue.filter((r) => r.completedAt);
    if (completed.length === 0) return 0;

    const totalTime = completed.reduce((sum, r) => sum + (r.completedAt! - r.createdAt), 0);
    return Math.round(totalTime / completed.length);
  }

  /**
   * Escalate overdue approvals
   */
  escalateOverdue(): ApprovalRequest[] {
    const overdue = this.queue.filter((r) => r.status === "pending" && r.expiresAt < Date.now());

    overdue.forEach((req) => {
      // Mark as escalated
      req.status = "in_review";
      req.notes = req.notes ? `${req.notes}\nEscalated after timeout` : "Escalated after timeout";

      // Notify next level approvers
      this.notifyApprovers(req);
    });

    return overdue;
  }

  /**
   * Clear old completed approvals
   */
  clearOldApprovals(olderThanDays: number = 30): number {
    const cutoffTime = Date.now() - olderThanDays * 24 * 60 * 60 * 1000;
    const initialLength = this.queue.length;

    this.queue = this.queue.filter(
      (r) => r.completedAt === undefined || r.completedAt > cutoffTime
    );

    return initialLength - this.queue.length;
  }
}
