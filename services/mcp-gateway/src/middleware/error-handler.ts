/**
 * Error Handler Middleware
 */

export function errorHandler(error: Error, request: Request): Response {
  const statusCode = error.message.includes("Rate limit") ? 429 : 500;
  const environment = request.url.includes("staging") ? "staging" : "production";

  return new Response(
    JSON.stringify({
      error: error.message,
      status: statusCode,
      timestamp: new Date().toISOString(),
      path: new URL(request.url).pathname,
      environment,
    }),
    {
      status: statusCode,
      headers: {
        "Content-Type": "application/json",
        "X-Error-Id": crypto.randomUUID(),
      },
    }
  );
}
