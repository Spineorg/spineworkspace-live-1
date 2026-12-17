import { expect, it } from "vitest";
import { knowledgeSearchRequest } from "./knowledge-search-request";

it("translates the public SDK search into the owner's bounded read without changing verified authority", async () => {
  const request = new Request(
    "https://gateway.fixture/api/v1/knowledge/search?q=%20renewal%20&limit=5",
    {
      headers: {
        "x-tenant-id": "tenant-a",
        "x-user-id": "user-a",
        "x-workspace-id": "workspace-a",
        "x-iw-gateway-auth": "fixture-assertion",
      },
    }
  );
  const result = knowledgeSearchRequest(request);
  expect(result).toBeInstanceOf(Request);
  if (!(result instanceof Request)) throw new Error("Expected owner request");
  expect(result.method).toBe("POST");
  expect(new URL(result.url).pathname).toBe("/knowledge/search");
  expect(new URL(result.url).search).toBe("");
  expect(await result.json()).toEqual({ query: "renewal", top_k: 5 });
  for (const [key, value] of request.headers) expect(result.headers.get(key)).toBe(value);
});

it("uses the owner's default result limit", async () => {
  const result = knowledgeSearchRequest(
    new Request("https://gateway.fixture/api/v1/knowledge/search?q=renewal")
  );
  if (!(result instanceof Request)) throw new Error("Expected owner request");
  expect(await result.json()).toEqual({ query: "renewal", top_k: 10 });
});

it.each([
  "",
  "?q=",
  "?q=%20",
  "?q=a&q=b",
  "?q=a&limit=0",
  "?q=a&limit=101",
  "?q=a&limit=1.5",
  "?q=a&limit=1&limit=2",
  "?q=a&tenant_id=other",
  `?q=${"x".repeat(1001)}`,
])("rejects invalid selectors before sending a search: %s", (query) => {
  const result = knowledgeSearchRequest(
    new Request(`https://gateway.fixture/api/v1/knowledge/search${query}`)
  );
  expect(result).toBeInstanceOf(Response);
  expect((result as Response).status).toBe(400);
});
