import { adminOnly } from "../../../../lib/access";
import { listChunks } from "../../../../lib/sessions";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/** What there is to play for one session. */
export const GET = adminOnly(async (_request, { params }: Context) => {
  const chunks = await listChunks((await params).id);
  return chunks ? Response.json({ chunks }) : new Response(null, { status: 404 });
});
