/**
 * Validation Middleware
 */

export async function validationMiddleware(request: Request): Promise<void> {
  if (request.method === "POST" || request.method === "PUT") {
    const contentType = request.headers.get("Content-Type");

    if (!contentType?.includes("application/json")) {
      throw new Error("Content-Type must be application/json");
    }

    try {
      await request.json();
    } catch (e) {
      throw new Error("Invalid JSON in request body");
    }
  }
}
