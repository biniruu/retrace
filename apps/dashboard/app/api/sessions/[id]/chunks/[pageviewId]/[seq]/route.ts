import { adminOnly } from "../../../../../../../lib/access";
import { getChunk } from "../../../../../../../lib/sessions";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string; pageviewId: string; seq: string }> };

/** Stream a stored chunk as is; the browser decompresses it. */
export const GET = adminOnly(async (_request, { params }: Context) => {
  const { id, pageviewId, seq } = await params;
  const chunk = await getChunk(id, pageviewId, seq);
  if (!chunk) return new Response(null, { status: 404 });
  return new Response(chunk.body, {
    // Not `content-encoding`, which would let something on the way unpack it.
    headers: { "content-type": chunk.encoding === "gz" ? "application/gzip" : "application/json" },
  });
});
