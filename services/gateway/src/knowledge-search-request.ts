/** Adapt the public read contract to the Knowledge owner's search command. */
export function knowledgeSearchRequest(request: Request): Request | Response {
  const url = new URL(request.url);
  const query = url.searchParams.get("q")?.trim();
  const rawLimit = url.searchParams.get("limit");
  if (
    !query ||
    query.length > 1000 ||
    url.searchParams.getAll("q").length !== 1 ||
    url.searchParams.getAll("limit").length > 1 ||
    [...url.searchParams.keys()].some((key) => key !== "q" && key !== "limit") ||
    (rawLimit !== null &&
      (!/^\d+$/.test(rawLimit) || Number(rawLimit) < 1 || Number(rawLimit) > 100))
  ) {
    return Response.json(
      {
        error: "invalid_request",
        message: "Provide q (1–1000 characters) and an optional limit from 1 to 100.",
      },
      {
        status: 400,
        headers: { "cache-control": "no-store" },
      }
    );
  }
  url.pathname = "/knowledge/search";
  url.search = "";
  const headers = new Headers(request.headers);
  headers.set("content-type", "application/json");
  headers.delete("content-length");
  return new Request(url, {
    method: "POST",
    headers,
    body: JSON.stringify({ query, top_k: rawLimit === null ? 10 : Number(rawLimit) }),
    redirect: "manual",
    signal: request.signal,
  });
}
