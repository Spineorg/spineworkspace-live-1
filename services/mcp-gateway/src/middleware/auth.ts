/**
 * Authentication Middleware
 */

export async function authMiddleware(request: Request, env: Env): Promise<void> {
  const authHeader = request.headers.get("Authorization");

  if (!authHeader) {
    throw new Error("Missing Authorization header");
  }

  const [scheme, token] = authHeader.split(" ");

  if (scheme !== "Bearer") {
    throw new Error("Invalid Authorization scheme");
  }

  if (!token) {
    throw new Error("Missing Bearer token");
  }

  // Validate token against MCP registry
  // In production, this would validate against a JWT or API key registry
}

interface Env {
  ENVIRONMENT: string;
}
