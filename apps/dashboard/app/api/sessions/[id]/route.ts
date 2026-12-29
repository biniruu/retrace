import { adminOnly } from "../../../../lib/access";
import { deleteSession } from "../../../../lib/delete";
import { getSession } from "../../../../lib/sessions";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/** What there is to play for one session, and what happened in it. */
export const GET = adminOnly(async (_request, { params }: Context) => {
  const details = await getSession((await params).id);
  return details ? Response.json(details) : new Response(null, { status: 404 });
});

export const DELETE = adminOnly(async (_request, { params }: Context) =>
  new Response(null, { status: (await deleteSession((await params).id)) ? 204 : 404 }));
