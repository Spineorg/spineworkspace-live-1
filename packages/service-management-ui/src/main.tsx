import { ClerkProvider, SignInButton, UserButton, useAuth } from "@clerk/react";
import { StrictMode, useMemo } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { createHttpClient } from "../../../apps/platform/src/service-management/data/http";
import "../../../apps/platform/src/service-management/styles.css";

const api = import.meta.env.VITE_SERVICE_MANAGEMENT_API_URL;
const key = import.meta.env.VITE_CLERK_PUBLISHABLE_KEY?.trim();

function SignedConsole() {
  const { isLoaded, isSignedIn, getToken, sessionId, orgId } = useAuth();
  const client = useMemo(() => createHttpClient(api, undefined, isSignedIn
    ? () => getToken({ template: "spine-runtime" })
    : undefined), [isSignedIn, getToken, sessionId, orgId]);
  if (!isLoaded) return <main role="status">Checking your session…</main>;
  const account = isSignedIn
    ? <UserButton />
    : <SignInButton mode="modal"><button type="button" className="f-button f-primary f-sm">Sign in</button></SignInButton>;
  // Clear previously displayed history and pending operations on sign-out or a workspace change.
  return <App key={JSON.stringify([sessionId, orgId])} client={client} account={account} />;
}

// Preview never contacts Clerk. The public inventory remains usable while authentication is being configured.
const screen = !api
  ? <App client={(await import("../../../apps/platform/src/service-management/data/preview")).createPreviewClient()} />
  : key
    ? <ClerkProvider publishableKey={key}><SignedConsole /></ClerkProvider>
    : <App client={createHttpClient(api)} />;

createRoot(document.getElementById("root")!).render(<StrictMode>{screen}</StrictMode>);
