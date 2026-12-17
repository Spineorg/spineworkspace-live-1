import { ArrowRight } from "lucide-react";
import { useFlow } from "../flow/context";
import type { AdminSurfaceLink } from "./registry";

/** Next.js-free console navigation bound to the Platform hash router. */
export function ConsoleNav({ links }: { links: AdminSurfaceLink[] }) {
  const { navigate, routeId } = useFlow();
  const groups = [...new Set(links.map(link => link.group))];
  return (
    <nav className="next-action-list" aria-label="Admin surfaces">
      {groups.map(group => (
        <section key={group} aria-label={group}>
          <small>{group}</small>
          {links.filter(link => link.group === group).map(link => (
            <button key={link.id} className={routeId === link.routeId ? "active" : ""} onClick={() => navigate(link.routeId)}>
              <span>{link.title}</span><ArrowRight size={14} />
            </button>
          ))}
        </section>
      ))}
    </nav>
  );
}
