import { adminOnly } from "../../../lib/access";
import { getUsage } from "../../../lib/usage";

export const dynamic = "force-dynamic";

export const GET = adminOnly(async () => Response.json({ usage: await getUsage(Date.now()) }));
