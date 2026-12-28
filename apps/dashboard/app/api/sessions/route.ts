import { adminOnly } from "../../../lib/access";
import { readRange } from "../../../lib/refusal";
import { listSessions } from "../../../lib/sessions";

export const dynamic = "force-dynamic";

export const GET = adminOnly(async (request) =>
  Response.json({ sessions: await listSessions(readRange(new URL(request.url).searchParams)) }));
