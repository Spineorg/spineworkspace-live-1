import { ArrowDown, Bot, Cpu, GitBranch, User, Workflow } from "lucide-react";
import { cn } from "../lib/utils";
import { PlatformBadge } from "./badges";

export type ActorKind = "user" | "twin" | "agent" | "workflow" | "machine";

export interface AuthorityActor {
  kind: ActorKind;
  name: string;
  /** Effective role at this level. Never wider than the level above. */
  role: string;
  /** Policy or pack that narrowed authority at this level, if any. */
  narrowedBy?: string;
  /** Rendered for `machine` actors: the service principal id. */
  principalId?: string;
}

const actorIcon: Record<ActorKind, typeof User> = {
  user: User,
  twin: GitBranch,
  agent: Bot,
  workflow: Workflow,
  machine: Cpu,
};

const actorLabel: Record<ActorKind, string> = {
  user: "User",
  twin: "Twin",
  agent: "Agent",
  workflow: "Workflow",
  machine: "Service principal",
};

/**
 * User → Twin → Agent → Workflow. Authority flows down and narrows; it never
 * widens. The chain makes the delegation visible on every approval card,
 * agent row and workflow run.
 */
export function AuthorityChain({
  actors,
  compact = false,
  className,
}: {
  actors: AuthorityActor[];
  compact?: boolean;
  className?: string;
}) {
  return (
    <ol className={cn("flex flex-col", className)} aria-label="Authority chain">
      {actors.map((actor, i) => {
        const Icon = actorIcon[actor.kind];
        const isMachine = actor.kind === "machine";
        return (
          <li key={`${actor.kind}-${actor.name}-${i}`} className="flex flex-col">
            <div
              className={cn(
                "flex items-center gap-2 rounded-md border px-2.5",
                compact ? "py-1.5" : "py-2",
                isMachine ? "border-dashed border-border bg-muted/40" : "border-border bg-card"
              )}
            >
              <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] uppercase tracking-wider text-muted-foreground">
                    {actorLabel[actor.kind]}
                  </span>
                  <span className="truncate text-xs font-medium text-foreground">{actor.name}</span>
                </div>
                {actor.principalId ? (
                  <span className="block truncate font-mono text-[10px] text-muted-foreground">
                    {actor.principalId}
                  </span>
                ) : null}
              </div>
              <PlatformBadge variant={isMachine ? "machine" : i === 0 ? "primary" : "neutral"}>
                {isMachine ? "machine" : actor.role}
              </PlatformBadge>
            </div>
            {i < actors.length - 1 ? (
              <div className="flex items-center gap-1.5 py-0.5 pl-3 text-[10px] text-muted-foreground">
                <ArrowDown className="h-3 w-3" aria-hidden />
                <span>
                  runs as {actors[0]?.name ?? "user"}
                  {actors[i + 1]?.narrowedBy ? (
                    <>
                      {" · narrowed by "}
                      <span className="font-mono">{actors[i + 1]?.narrowedBy}</span>
                    </>
                  ) : null}
                </span>
              </div>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}
