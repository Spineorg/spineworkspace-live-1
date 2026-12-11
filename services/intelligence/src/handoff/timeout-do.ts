import { DurableObject } from "cloudflare:workers";
import { transitionTo } from "./state-machine";
import { getTenantClass } from "../tenant";

interface TimeoutState {
  package_id: string;
  tenant_id: string;
  timeout_seconds: number;
}

export class HandoffTimeoutDO extends DurableObject {
  async scheduleTimeout(state: TimeoutState): Promise<void> {
    await this.ctx.storage.put("package_state", state);
    const alarmTime = Date.now() + state.timeout_seconds * 1000;
    await this.ctx.storage.setAlarm(alarmTime);

    console.log(
      JSON.stringify({
        event: "handoff_timeout_scheduled",
        package_id: state.package_id,
        tenant_id: state.tenant_id,
        timeout_seconds: state.timeout_seconds,
        fires_at: new Date(alarmTime).toISOString(),
        timestamp: new Date().toISOString(),
      })
    );
  }

  async cancelTimeout(): Promise<void> {
    const state = await this.ctx.storage.get<TimeoutState>("package_state");
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();

    if (state) {
      console.log(
        JSON.stringify({
          event: "handoff_timeout_cancelled",
          package_id: state.package_id,
          tenant_id: state.tenant_id,
          reason: "outcome_received",
          timestamp: new Date().toISOString(),
        })
      );
    }
  }

  async alarm(): Promise<void> {
    const state = await this.ctx.storage.get<TimeoutState>("package_state");
    if (!state) return;

    const { package_id, tenant_id } = state;
    const now = new Date().toISOString();
    const tenantClass = await getTenantClass(tenant_id, this.env as any);

    if (tenantClass === "customer_zero") {
      console.warn(
        JSON.stringify({
          event: "handoff_timeout_cz_escalation",
          package_id,
          tenant_id,
          tenant_class: "customer_zero",
          action: "escalate_per_policy",
          timestamp: now,
        })
      );
      return;
    }

    const result = await transitionTo(
      (this.env as any).D1,
      package_id,
      "FAILED",
      "timeout_do",
      "outcome_timeout"
    );

    console.log(
      JSON.stringify({
        event: "handoff_timeout_fired",
        package_id,
        tenant_id,
        tenant_class: tenantClass,
        transition_success: result.success,
        reason: "outcome_timeout",
        timestamp: now,
      })
    );

    await this.ctx.storage.deleteAll();
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/schedule" && request.method === "POST") {
      const body = (await request.json()) as TimeoutState;
      await this.scheduleTimeout(body);
      return new Response(JSON.stringify({ scheduled: true, package_id: body.package_id }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (url.pathname === "/cancel" && request.method === "POST") {
      await this.cancelTimeout();
      return new Response(JSON.stringify({ cancelled: true }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    return new Response("Not Found", { status: 404 });
  }
}
