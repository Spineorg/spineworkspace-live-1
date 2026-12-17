#!/usr/bin/env node

/**
 * IW Spine Network CLI — stdio transport for local AI tools
 *
 * Usage:
 *   npx iw-spine-network
 *   iw-spine-network --gateway-url https://gateway.spineworkspace.com --session "$IW_SESSION"
 *
 * The session bearer is the signed-in account. The gateway resolves the tenant.
 * --api-key and IW_API_KEY are accepted as that same bearer.
 */

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createSpineMcpServer } from "./index.js";

async function main() {
  const args = process.argv.slice(2);

  const gatewayUrl =
    args.find((_, i, a) => a[i - 1] === "--gateway-url") ||
    process.env.IW_GATEWAY_URL ||
    "https://gateway.spineworkspace.com";

  const session =
    args.find((_, i, a) => a[i - 1] === "--session") ||
    process.env.IW_SESSION ||
    args.find((_, i, a) => a[i - 1] === "--api-key") ||
    process.env.IW_API_KEY;

  const server = createSpineMcpServer({
    gatewayUrl,
    apiKey: session,
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);

  console.error("SpineWorkspace Spine Network server started");
  console.error(`Gateway: ${gatewayUrl}`);
}

main().catch((error) => {
  console.error("Fatal error:", error);
  process.exit(1);
});
