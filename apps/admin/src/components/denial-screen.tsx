import { Banner, Panel } from "@spineworkspace/design-system/primitives";
import type { OperatorDenial } from "@spineworkspace/operator-auth/authority";

const HEADINGS: Record<string, string> = {
  UNAUTHENTICATED: "Operator authentication required",
  INVALID_CREDENTIAL: "Credential could not be verified",
  SESSION_EXPIRED: "Operator session expired",
  OPERATOR_AUTH_NOT_CONFIGURED: "Operator sign-in is not configured",
  OPERATOR_STORE_UNAVAILABLE: "Operator authority is unavailable",
  OPERATOR_GRANT_MISSING: "No operator grant",
  IDENTITY_SUSPENDED: "Identity suspended",
  SCOPE_REQUIRED: "Insufficient operator scope",
};

export function DenialScreen({ denial }: { denial: OperatorDenial }) {
  const heading = HEADINGS[denial.code] ?? "Access denied";
  const variant =
    denial.status === 503 ? "warning" : denial.status === 403 ? "destructive" : "info";

  return (
    <div className="mx-auto flex min-h-screen w-full max-w-2xl flex-col justify-center gap-4 px-6 py-16">
      <div>
        <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          Spine InnovTech · Platform Admin
        </p>
        <h1 className="mt-1 font-display text-2xl font-semibold tracking-tight text-foreground">
          {heading}
        </h1>
      </div>

      <Banner variant={variant} title={denial.message}>
        {denial.detail ?? "The console could not establish operator authority for this request."}
      </Banner>

      <Panel title="Why this is separate from your product account">
        <div className="space-y-2 text-sm leading-6 text-muted-foreground">
          <p>
            Platform Admin is an internal operations surface. It resolves an operator grant
            from the verified identity record on the server, before any estate data is read.
          </p>
          <p>
            Holding an administrator role inside a customer organization does not confer an
            operator grant. Operator roles are a separate namespace and are never derived from a
            request header, a query parameter or a client-side claim.
          </p>
        </div>
      </Panel>

      <dl className="grid grid-cols-1 gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-2">
        <div className="flex flex-col gap-0.5 bg-card px-4 py-3">
          <dt className="text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
            code
          </dt>
          <dd className="break-all font-mono text-xs text-foreground">{denial.code}</dd>
        </div>
        <div className="flex flex-col gap-0.5 bg-card px-4 py-3">
          <dt className="text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
            http status
          </dt>
          <dd className="font-mono text-xs text-foreground">{denial.status}</dd>
        </div>
      </dl>
    </div>
  );
}
