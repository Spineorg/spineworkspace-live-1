/** Private Gateway-to-Intelligence boundary. Never accepted from a public body. */
export interface TwinDomainContext {
  version: 1;
  mode: "unrestricted" | "restricted";
  domainId: string | null;
  contextKey: string | null;
}
export function parseTwinDomainContext(value: unknown): TwinDomainContext | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (
    Object.keys(row).sort().join() !== "contextKey,domainId,mode,version" ||
    row.version !== 1 ||
    (row.mode !== "unrestricted" && row.mode !== "restricted")
  )
    return null;
  if (
    !(
      row.domainId === null ||
      (typeof row.domainId === "string" && /^[a-z][a-z0-9-]{0,63}$/.test(row.domainId))
    ) ||
    !(
      row.contextKey === null ||
      (typeof row.contextKey === "string" && /^[a-f0-9]{64}$/.test(row.contextKey))
    )
  )
    return null;
  if (
    (row.domainId === null) !== (row.contextKey === null) ||
    (row.mode === "restricted" && row.domainId === null)
  )
    return null;
  return {
    version: 1,
    mode: row.mode,
    domainId: typeof row.domainId === "string" ? row.domainId : null,
    contextKey: typeof row.contextKey === "string" ? row.contextKey : null,
  };
}
export const TWIN_DOMAIN_CONTEXT_HEADER = "x-twin-domain-context";
export function readTwinDomainContext(request: Request): TwinDomainContext | null {
  try {
    return parseTwinDomainContext(
      JSON.parse(decodeURIComponent(request.headers.get(TWIN_DOMAIN_CONTEXT_HEADER) || ""))
    );
  } catch {
    return null;
  }
}
export function twinDomainContextHeader(value: TwinDomainContext): string {
  return encodeURIComponent(JSON.stringify(value));
}
export function sameTwinDomainContext(left: TwinDomainContext, right: TwinDomainContext): boolean {
  return (
    left.mode === right.mode &&
    left.domainId === right.domainId &&
    left.contextKey === right.contextKey
  );
}
/** Bounded UTF-8 JSON for Twin text (the MCP command limit is intentionally smaller). */
export async function readTwinCommand(request: Request): Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader) throw new SyntaxError("invalid_twin_request");
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timeout = setTimeout(() => reject(new SyntaxError("invalid_twin_request")), 2000);
  });
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const item = await Promise.race([reader.read(), deadline]);
      if (item.done) break;
      size += item.value.byteLength;
      if (size > 32_000) throw new SyntaxError("invalid_twin_request");
      chunks.push(item.value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes));
  } finally {
    if (timeout) clearTimeout(timeout);
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
