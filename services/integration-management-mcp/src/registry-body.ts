import { RegistryAuthorityError } from "./canonical-registry-authority";
/** Bound bytes and time before allocating a JSON body. Cancellation is best effort. */
export async function readRegistryBody(request: Request): Promise<unknown> {
  if (!/^application\/json(?:;|$)/i.test(request.headers.get("content-type") ?? ""))
    throw new RegistryAuthorityError("json_content_type_required", 415);
  const reader = request.body?.getReader();
  if (!reader) throw new RegistryAuthorityError("invalid_registry_body", 400);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let size = 0;
  const chunks: Uint8Array[] = [];
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new RegistryAuthorityError("registry_body_timeout", 408)),
      5000
    );
  });
  try {
    await Promise.race([
      timeout,
      (async () => {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          size += value.length;
          if (size > 65536) throw new RegistryAuthorityError("registry_body_too_large", 413);
          chunks.push(value);
        }
      })(),
    ]);
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    try {
      return JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes));
    } catch {
      throw new RegistryAuthorityError("invalid_registry_body", 400);
    }
  } finally {
    clearTimeout(timer);
    void reader.cancel().catch(() => {});
  }
}
