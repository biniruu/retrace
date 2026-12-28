import { env } from "cloudflare:workers";

type Site = { id: string; timezone: string };

/**
 * The site a request is for, or the status to refuse it with. The key is public
 * and `Origin` can be forged outside a browser, so this only keeps junk out.
 */
export async function findSite(request: Request, publicKey: string): Promise<Site | 403 | 404> {
  const site = await env.DB.prepare(
    "SELECT id, timezone, origins FROM sites WHERE public_key = ? AND archived_at IS NULL",
  )
    .bind(publicKey)
    .first<Site & { origins: string }>();
  if (!site) return 404;
  const origins: unknown[] = JSON.parse(site.origins);
  return origins.includes(request.headers.get("origin")) ? { id: site.id, timezone: site.timezone } : 403;
}
