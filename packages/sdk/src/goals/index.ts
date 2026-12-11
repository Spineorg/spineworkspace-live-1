import { GatewayClient, type GatewayClientOptions } from "../client";

export interface Goal {
  id: string;
  title: string;
  description: string;
  targetDate: string;
  progress: number;
  status: "on-track" | "at-risk" | "completed" | "paused";
  milestones: Milestone[];
  ownerId: string;
}

export interface Milestone {
  id: string;
  goalId: string;
  title: string;
  dueDate: string;
  completed: boolean;
}

export class GoalsClient extends GatewayClient {
  constructor(opts: GatewayClientOptions) {
    super(opts);
  }

  async getGoals(userId?: string): Promise<Goal[]> {
    return this.get<Goal[]>("/api/v1/goals", userId ? { userId } : undefined);
  }

  async getGoal(id: string): Promise<Goal> {
    return this.get<Goal>(`/api/v1/goals/${id}`);
  }

  async createGoal(data: Omit<Goal, "id" | "milestones">): Promise<Goal> {
    return this.post<Goal>("/api/v1/goals", data);
  }

  async updateGoal(id: string, data: Partial<Goal>): Promise<Goal> {
    return this.patch<Goal>(`/api/v1/goals/${id}`, data);
  }

  async completeMilestone(goalId: string, milestoneId: string): Promise<Milestone> {
    return this.patch<Milestone>(`/api/v1/goals/${goalId}/milestones/${milestoneId}`, {
      completed: true,
    });
  }
}
