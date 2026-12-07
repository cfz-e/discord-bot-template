/** JSON response with `content-type: application/json`. */
export function json(body: unknown, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  headers.set("content-type", "application/json");
  return new Response(JSON.stringify(body), { ...init, headers });
}

/** Plain-text error response. Never put request data or configuration values into `message`. */
export function textResponse(status: number, message: string, headers?: HeadersInit): Response {
  const h = new Headers(headers);
  h.set("content-type", "text/plain; charset=utf-8");
  return new Response(message, { status, headers: h });
}

/** Reads the body as raw bytes, refusing bodies larger than `maxBytes` (null when too large). */
export async function readBody(req: Request, maxBytes: number): Promise<Uint8Array<ArrayBuffer> | null> {
  const declared = req.headers.get("content-length");
  if (declared !== null && Number(declared) > maxBytes) return null;
  const bytes = new Uint8Array(await req.arrayBuffer());
  return bytes.length > maxBytes ? null : bytes;
}

/** Strict UTF-8 decode (BOM kept, so a body with a BOM fails JSON.parse) followed by JSON.parse. */
export function parseJsonBytes(bytes: Uint8Array): { ok: true; value: unknown } | { ok: false; reason: "invalid_encoding" | "invalid_json" } {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return { ok: false, reason: "invalid_encoding" };
  }
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false, reason: "invalid_json" };
  }
}
