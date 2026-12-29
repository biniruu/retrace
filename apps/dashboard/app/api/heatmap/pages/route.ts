import { adminOnly } from "../../../../lib/access";
import { listPages } from "../../../../lib/heatmap";
import { readRange } from "../../../../lib/refusal";

export const dynamic = "force-dynamic";

/** The pages to choose from. */
export const GET = adminOnly(async (request) =>
  Response.json({ pages: await listPages(readRange(new URL(request.url).searchParams)) }));
