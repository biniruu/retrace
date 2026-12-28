import { env } from "cloudflare:workers";

export type Site = { id: string; timezone: string; allowedParams: string[] };

/**
 * The site a request is for, or the status to refuse it with. The key is public
 * and `Origin` can be forged outside a browser, so this only keeps junk out.
 */
export async function findSite(request: Request, publicKey: string): Promise<Site | 403 | 404> {
  const site = await env.DB.prepare(
    "SELECT id, timezone, origins, allowed_params FROM sites WHERE public_key = ? AND archived_at IS NULL",
  )
    .bind(publicKey)
    .first<{ id: string; timezone: string; origins: string; allowed_params: string }>();
  if (!site) return 404;
  const origins: unknown[] = JSON.parse(site.origins);
  if (!origins.includes(request.headers.get("origin"))) return 403;
  return { id: site.id, timezone: site.timezone, allowedParams: JSON.parse(site.allowed_params) };
}
