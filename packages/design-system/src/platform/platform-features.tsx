import { API_LAYERS, DESIGN_PLANES, appsForLayer } from "../foundation/app-logos";
import { AppLogo } from "./app-logo";

const PATH = [
  { id: "context", label: "Context" },
  { id: "work", label: "Work", current: true },
  { id: "approval", label: "Approval" },
  { id: "verified", label: "Verified" },
] as const;

/**
 * Home and platform section.
 * Salesforce Lightning supplies the record path.
 * MuleSoft supplies the experience → process → system API path.
 * App marks load from the icon CDN.
 */
export function PlatformFeatures() {
  const salesforce = DESIGN_PLANES[0];
  const mulesoft = DESIGN_PLANES[1];

  return (
    <section className="iw-platform-features" aria-labelledby="platform-features-title">
      <div className="iw-platform-features__inner mx-auto max-w-[1180px]">
        <header className="iw-platform-features__header">
          <AppLogo id={salesforce.id} name={salesforce.name} className="iw-app-logo iw-app-logo--plane" />
          <div>
            <h2 id="platform-features-title">Platform features</h2>
            <p>
              Work follows a Salesforce record. Connections follow a MuleSoft API path, from the
              app a person opens to the system that owns the record.
            </p>
          </div>
        </header>

        <div className="iw-plane-grid">
          <article className="iw-plane iw-plane--salesforce" aria-labelledby="salesforce-plane">
            <div className="iw-plane__title">
              <AppLogo id={salesforce.id} name={salesforce.name} />
              <h3 id="salesforce-plane">Salesforce work plane</h3>
            </div>
            <p>A record moves through context, the current work, approval, and a verified outcome.</p>
            <ol className="iw-path" aria-label="Record path">
              {PATH.map((step) => (
                <li
                  key={step.id}
                  className={"current" in step && step.current ? "is-current" : undefined}
                  aria-current={"current" in step && step.current ? "step" : undefined}
                >
                  {step.label}
                </li>
              ))}
            </ol>
          </article>

          <article className="iw-plane iw-plane--mulesoft" aria-labelledby="mulesoft-plane">
            <div className="iw-plane__title">
              <AppLogo id={mulesoft.id} name={mulesoft.name} />
              <h3 id="mulesoft-plane">MuleSoft API path</h3>
            </div>
            <p>Each connection sits on one layer. The layer says where the app belongs.</p>
            <ol className="iw-api-path">
              {API_LAYERS.map((layer) => (
                <li key={layer.id} className={`iw-api-path__${layer.id}`}>
                  <strong>{layer.title}</strong>
                  <span>{layer.body}</span>
                </li>
              ))}
            </ol>
          </article>
        </div>

        {API_LAYERS.map((layer) => (
          <div key={layer.id} className={`iw-layer iw-layer--${layer.id}`}>
            <div className="iw-layer__heading">
              <h3>{layer.title}</h3>
              <p>{layer.body}</p>
            </div>
            <ul className="iw-app-grid">
              {appsForLayer(layer.id).map((app) => (
                <li key={app.id}>
                  <span className="iw-app-tile">
                    <AppLogo id={app.id} name={app.name} />
                    <span>{app.name}</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))}

        <p className="iw-platform-features__note">
          These are catalog apps. A connection still needs permission in your workspace.{" "}
          <a href="/connections">Review connections</a>
        </p>
      </div>
    </section>
  );
}
