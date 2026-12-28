import { adminOnly } from "../../../lib/access";
import { readBody } from "../../../lib/refusal";
import { addSite, listSites } from "../../../lib/sites";
import { ingestOrigin } from "../../../lib/storage";

export const dynamic = "force-dynamic";

export const GET = adminOnly(async () => Response.json({ sites: await listSites(), ingestOrigin: ingestOrigin() }));

export const POST = adminOnly(async (request) =>
  Response.json({ id: await addSite(await readBody(request)) }, { status: 201 }));
