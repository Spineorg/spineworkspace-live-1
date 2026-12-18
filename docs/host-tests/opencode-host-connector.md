# OpenCode host connector

Open this repository in OpenCode 2 and select **spine-network** in `/mcps`. Complete the Clerk sign-in when prompted. The project config uses Spine Network's existing public MCP endpoint and One Auth OAuth with PKCE. The server resolves workspace membership; the project sends no tenant headers or shared keys. OpenCode keeps its OAuth session outside the repository.

Verify with `opencode mcp list`. After it shows `connected`, call `get_my_continuity` to confirm access to the intended workspace. If using an existing OpenCode tool to submit source evidence, use `store_in_spine` with `source_plane: "host"`. Submit only the permitted evidence and provenance. A queued receipt is pending review; it grants no provider access and makes no canonical write.

The connector does not copy OpenCode's existing provider credentials or grant Spine authority to run those tools. Capability reuse still requires a separately verified host binding and the existing governance path.
