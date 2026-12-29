import { adminOnly } from "../../../lib/access";
import { addClickEvent, listClickEvents } from "../../../lib/events";
import { readBody, readSite } from "../../../lib/refusal";

export const dynamic = "force-dynamic";

export const GET = adminOnly(async (request) =>
  Response.json({ clickEvents: await listClickEvents(readSite(new URL(request.url).searchParams)) }));

export const POST = adminOnly(async (request) => {
  const siteId = readSite(new URL(request.url).searchParams);
  return Response.json({ id: await addClickEvent(siteId, await readBody(request)) }, { status: 201 });
});
