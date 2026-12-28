import { adminOnly } from "../../../lib/access";
import { getHeatmap, readHeatmapQuery } from "../../../lib/heatmap";

export const dynamic = "force-dynamic";

export const GET = adminOnly(async (request) =>
  Response.json(await getHeatmap(readHeatmapQuery(new URL(request.url).searchParams))));
