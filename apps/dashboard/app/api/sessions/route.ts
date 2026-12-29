import { adminOnly } from "../../../lib/access";
import { readFilter } from "../../../lib/filters";
import { listSessions } from "../../../lib/sessions";

export const dynamic = "force-dynamic";

export const GET = adminOnly(async (request) => {
  const { searchParams } = new URL(request.url);
  return Response.json(await listSessions(await readFilter(searchParams), searchParams.get("before")));
});
