import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Cloudflare Workers rejects redirect: "error" when a Request is constructed ("Invalid redirect
// value, must be one of follow or manual"). Node accepts it, so unit tests alone never caught it.
// Gateway subrequests use "manual" and treat any non-ok (including 3xx) response as a failure.
describe("Workers redirect mode", () => {
  it('no Gateway source builds a request with redirect: "error"', () => {
    const dir = join(__dirname);
    const offenders = readdirSync(dir)
      .filter((name) => name.endsWith(".ts") && !name.endsWith(".test.ts"))
      .filter((name) => /redirect:\s*["']error["']/.test(readFileSync(join(dir, name), "utf8")));
    expect(offenders).toEqual([]);
  });
});
