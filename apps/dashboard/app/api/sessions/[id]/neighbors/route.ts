import { adminOnly } from "../../../../../lib/access";
import { readFilter } from "../../../../../lib/filters";
import { neighborsOf } from "../../../../../lib/sessions";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/** The sessions before and after this one, in the list with the same filters. */
export const GET = adminOnly(async (request, { params }: Context) => {
  const neighbors = await neighborsOf((await params).id, await readFilter(new URL(request.url).searchParams));
  return neighbors ? Response.json(neighbors) : new Response(null, { status: 404 });
});
