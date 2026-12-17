import { useMemo } from "react";
import { getSessionToken } from "../providers/auth";
import { App } from "./App";
import { createHttpClient } from "./data/http";
import { createPreviewClient } from "./data/preview";
import "./styles.css";

// Platform's Services module renders the Service Management console in place, under its own
// route, using the Platform session. Without a configured control-plane API it shows the
// declared inventory only, exactly as the standalone preview build does.
const api = import.meta.env.VITE_SERVICE_MANAGEMENT_API_URL as string | undefined;

export default function PlatformServiceManagement() {
  const client = useMemo(() => (api ? createHttpClient(api, undefined, getSessionToken) : createPreviewClient()), []);
  return <App client={client} routeBase="platform/services" />;
}
