import { adminOnly } from "../../../lib/access";
import { readRange } from "../../../lib/refusal";
import { getStats } from "../../../lib/stats";

export const dynamic = "force-dynamic";

export const GET = adminOnly(async (request) => Response.json(await getStats(readRange(new URL(request.url).searchParams))));
