import { adminOnly } from "../../../lib/access";
import { countEvents } from "../../../lib/events";
import { readRange } from "../../../lib/refusal";

export const dynamic = "force-dynamic";

export const GET = adminOnly(async (request) =>
  Response.json({ events: await countEvents(readRange(new URL(request.url).searchParams)) }));
