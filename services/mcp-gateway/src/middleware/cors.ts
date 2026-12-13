/**
 * CORS Middleware
 */

export function corsMiddleware(request: Request): void {
  const origin = request.headers.get("Origin");
  const allowedOrigins = [
    "https://platform.spineworkspace.com",
    "http://localhost:3000",
    "http://localhost:3001",
  ];

  if (origin && allowedOrigins.includes(origin)) {
    // CORS headers will be added by response interceptor
  }
}
