import { env } from "cloudflare:workers";
import {
  type ClickEventRule, defaultBanner, isSiteKey, readSettings, SETTINGS_COLUMNS, type SettingsRow, type SiteConfig,
} from "@retrace/shared";
import { reply } from "./http.ts";

/** `GET /v1/config/:siteKey`: what the tracker needs to know. Everything in it is public. */
export async function getConfig(siteKey: string): Promise<Response> {
  if (!isSiteKey(siteKey)) return reply(404);
  const row = await env.DB.prepare(`SELECT id, ${SETTINGS_COLUMNS} FROM sites WHERE public_key = ? AND archived_at IS NULL`)
    .bind(siteKey)
    .first<SettingsRow & { id: string }>();
  if (!row) return reply(404);
  const rules = await env.DB.prepare("SELECT name, selector FROM click_events WHERE site_id = ? ORDER BY created_at LIMIT 100")
    .bind(row.id)
    .all<ClickEventRule>();

  const { consentMode, banner, maskSelectors, blockSelectors, allowedParams } = readSettings(row);
  const config: SiteConfig = {
    consentMode, banner: banner ?? defaultBanner(consentMode), maskSelectors, blockSelectors, allowedParams,
    clickEvents: rules.results,
  };
  return Response.json(config, {
    headers: { "access-control-allow-origin": "*", "cache-control": "public, max-age=300" },
  });
}
