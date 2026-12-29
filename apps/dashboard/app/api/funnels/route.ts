import { adminOnly } from "../../../lib/access";
import { addFunnel, listFunnels } from "../../../lib/funnels";
import { readBody, readSite } from "../../../lib/refusal";

export const dynamic = "force-dynamic";

export const GET = adminOnly(async (request) =>
  Response.json({ funnels: await listFunnels(readSite(new URL(request.url).searchParams)) }));

export const POST = adminOnly(async (request) => {
  const siteId = readSite(new URL(request.url).searchParams);
  return Response.json({ id: await addFunnel(siteId, await readBody(request)) }, { status: 201 });
});
