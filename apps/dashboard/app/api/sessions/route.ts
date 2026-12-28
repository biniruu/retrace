import { adminOnly } from "../../../lib/access";
import { listSessions } from "../../../lib/sessions";

export const dynamic = "force-dynamic";

export const GET = adminOnly(async () => Response.json({ sessions: await listSessions() }));
