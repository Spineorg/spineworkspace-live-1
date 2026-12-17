import { Hono } from "hono";
const app = new Hono();
app.get("/health", (c) =>
  c.json({ status: "ok", service: "iw-min", free: "@cf/meta/llama-3.3-70b" })
);
app.get("/", (c) => c.json({ hello: "iw-agent-runtime minimal" }));
export default app;
