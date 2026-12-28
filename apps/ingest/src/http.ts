/** Declared body size, or null when it is missing or over the limit. */
export function bodySize(request: Request, max: number): number | null {
  const size = Number(request.headers.get("content-length") ?? NaN);
  return Number.isInteger(size) && size > 0 && size <= max ? size : null;
}

/**
 * An answer to the tracker. It holds only a status, which any site may read:
 * without the header, the tracker could not tell a refusal from a lost
 * connection, and would keep retrying.
 */
export const reply = (status: number) =>
  new Response(null, { status, headers: { "access-control-allow-origin": "*" } });
