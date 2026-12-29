import { adminOnly } from "../../../lib/access";
import { getUsage } from "../../../lib/usage";
import { now } from "../../../lib/now";

export const dynamic = "force-dynamic";

export const GET = adminOnly(async () => Response.json({ usage: await getUsage(now()) }));
