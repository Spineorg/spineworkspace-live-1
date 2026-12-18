import { initTRPC, TRPCError } from "@trpc/server";
import superjson from "superjson";
import type { TrpcContext } from "./context";
import { log } from "./lib/logger";
import { resolveCurrentAuthority } from "./services/current-authority";

const t = initTRPC.context<TrpcContext>().create({
  transformer: superjson,
  // G9: a procedure that throws never reaches app.onError — the tRPC fetch
  // adapter catches it and returns its own 500 JSON, so the Hono error handler
  // is bypassed entirely. That left the most common real failure (a mutation
  // 500ing) with NO structured record in app.log on the server side; it only
  // appeared if the caller happened to log it in its own catch. This hook is the
  // missing server-side safety net. INTERNAL_SERVER_ERROR only: a thrown
  // TRPCError like UNAUTHORIZED is a deliberate business answer, not a crash,
  // and logging those would drown the file.
  errorFormatter({ shape, error }) {
    if (error.code === "INTERNAL_SERVER_ERROR") {
      log.error("trpc procedure failed", {
        path: shape.data?.path,
        code: error.code,
        error: error.message,
        stack: error.stack,
      });
    }
    return shape;
  },
});

export const createRouter = t.router;
export const publicQuery = t.procedure;

const authorityErrors = { 401: "UNAUTHORIZED", 403: "FORBIDDEN", 503: "SERVICE_UNAVAILABLE" } as const;

/**
 * A verified One Auth identity plus an active membership re-read through
 * ctx.membership on every call. `roles` narrows the permitted membership
 * permission roles. The error message is the denial code; without a
 * registered membership authority every call is SERVICE_UNAVAILABLE.
 */
function currentMembershipProcedure(roles?: readonly string[]) {
  return t.procedure.use(async ({ ctx, next }) => {
    const authority = await resolveCurrentAuthority(ctx.req, ctx.membership);
    if (!authority.ok) throw new TRPCError({ code: authorityErrors[authority.status], message: authority.code });
    if (roles && !authority.context.roles.some(role => roles.includes(role))) {
      throw new TRPCError({ code: "FORBIDDEN", message: "current_role_not_permitted" });
    }
    return next({ ctx: { ...ctx, authority } });
  });
}

/** Any active member of the requested tenant workspace. */
export const memberProcedure = currentMembershipProcedure();
/** An active owner or admin of the requested tenant workspace. */
export const operatorProcedure = currentMembershipProcedure(["owner", "admin"]);
