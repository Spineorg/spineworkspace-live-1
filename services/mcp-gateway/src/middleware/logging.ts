/**
 * Logging Middleware
 */

export function loggingMiddleware(request: Request): void {
  const now = new Date().toISOString();
  const method = request.method;
  const url = new URL(request.url).pathname;

  console.log(`[${now}] ${method} ${url}`);
}
