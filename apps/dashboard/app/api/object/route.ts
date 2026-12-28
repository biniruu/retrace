import { adminOnly } from "../../../lib/access";
import { replays } from "../../../lib/storage";

export const dynamic = "force-dynamic";

/** Stream a stored chunk as is; the browser decompresses it. */
export const GET = adminOnly(async (request) => {
  const key = new URL(request.url).searchParams.get("key") ?? "";
  if (!/^[0-9a-z-]{1,64}$/.test(key)) return new Response(null, { status: 400 });

  const object = await replays().get(`probe/${key}.gz`);
  if (!object) return new Response(null, { status: 404 });
  return new Response(object.body, {
    headers: { "content-type": "application/octet-stream", "cache-control": "private, no-store" },
  });
});
