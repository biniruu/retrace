import { adminOnly } from "../../../../lib/access";
import { deleteClickEvent } from "../../../../lib/events";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export const DELETE = adminOnly(async (_request, { params }: Context) => {
  await deleteClickEvent((await params).id);
  return new Response(null, { status: 204 });
});
