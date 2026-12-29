import { adminOnly } from "../../../../lib/access";
import { changeFunnel, countFunnel, deleteFunnel, getFunnel } from "../../../../lib/funnels";
import { readBody, readRange } from "../../../../lib/refusal";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export const GET = adminOnly(async (request, { params }: Context) => {
  const range = readRange(new URL(request.url).searchParams);
  const funnel = await getFunnel(range.siteId, (await params).id);
  return funnel ? Response.json({ funnel, counts: await countFunnel(funnel, range) }) : Response.json({ error: "There is no such funnel" }, { status: 404 });
});

export const PUT = adminOnly(async (request, { params }: Context) => {
  await changeFunnel((await params).id, await readBody(request));
  return new Response(null, { status: 204 });
});

export const DELETE = adminOnly(async (_request, { params }: Context) => {
  await deleteFunnel((await params).id);
  return new Response(null, { status: 204 });
});
