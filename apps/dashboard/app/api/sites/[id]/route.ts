import { adminOnly } from "../../../../lib/access";
import { readBody } from "../../../../lib/refusal";
import { changeSite } from "../../../../lib/sites";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export const PUT = adminOnly(async (request, { params }: Context) => {
  await changeSite((await params).id, await readBody(request));
  return new Response(null, { status: 204 });
});
