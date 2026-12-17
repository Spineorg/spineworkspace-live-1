import { notFound } from "next/navigation";
import { requireScope } from "@spineworkspace/operator-auth/authority";
import { callerAuthorization, resolveOperatorForPage } from "@spineworkspace/operator-auth/server-session";
import { SURFACE_BY_ID } from "@/lib/surfaces/registry";
import { DenialScreen } from "./denial-screen";
import { SurfaceView } from "./surface-view";

/**
 * Renders one registered surface. Authority and scope are resolved on the
 * server for every request; a page is never reachable because a link exists.
 */
export async function SurfacePage({ id }: { id: string }) {
  const resolution = await resolveOperatorForPage();
  if (!resolution.ok) return <DenialScreen denial={resolution} />;

  const surface = SURFACE_BY_ID.get(id);
  if (!surface) notFound();

  const denial = requireScope(resolution, surface.scope);
  if (denial) return <DenialScreen denial={denial} />;

  const payload = await surface.load({
    actor: resolution.actor,
    support: resolution.support,
    authorization: await callerAuthorization(),
  });

  return <SurfaceView payload={payload} />;
}
