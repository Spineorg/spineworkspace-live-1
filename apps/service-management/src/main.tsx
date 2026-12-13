import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import type { ServiceManagementClient } from "./data/client";
import { createHttpClient } from "./data/http";
import "./styles.css";

// The API URL is fixed at build time. Only a preview build (no URL) loads the declared catalog into the
// browser; a build for the API never bundles it, so the deployed screens run no platform logic of their own.
const client: ServiceManagementClient = import.meta.env.VITE_SERVICE_MANAGEMENT_API_URL
  ? createHttpClient(import.meta.env.VITE_SERVICE_MANAGEMENT_API_URL)
  : (await import("./data/preview")).createPreviewClient();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App client={client} />
  </StrictMode>,
);
