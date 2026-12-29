import { adminOnly } from "../../../../lib/access";
import { deleteVisitor } from "../../../../lib/delete";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

/** Delete some of the sessions of one visitor ID. Ask again while any are left. */
export const DELETE = adminOnly(async (_request, { params }: Context) => Response.json(await deleteVisitor((await params).id)));
