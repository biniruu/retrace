import {
  isObject, isSiteKey, parseSettings, readSettings, SETTINGS_COLUMNS, type SettingsRow, settingsValues, type SiteSettings,
  wrongSettings,
} from "@retrace/shared";
import { Refusal } from "./refusal";
import { db } from "./storage";
import { now } from "./now";

export type Site = SiteSettings & {
  id: string;
  /** The public name in the install snippet. */
  key: string;
  isArchived: boolean;
  lastDataAt: number | null;
};

export async function listSites(): Promise<Site[]> {
  // Every batch holds a page view, so the newest one tells when data last came.
  const { results } = await db().prepare(
    `SELECT id, public_key AS key, archived_at, ${SETTINGS_COLUMNS},
       (SELECT MAX(started_at) FROM pageviews WHERE site_id = sites.id
        AND local_day = (SELECT MAX(local_day) FROM pageviews WHERE site_id = sites.id)) AS lastDataAt
     FROM sites ORDER BY archived_at IS NOT NULL, name, id`,
  ).all<SettingsRow & { id: string; key: string; archived_at: number | null; lastDataAt: number | null }>();
  return results.map((row) => ({
    id: row.id, key: row.key, isArchived: row.archived_at !== null, lastDataAt: row.lastDataAt, ...readSettings(row),
  }));
}

function readInput(body: Record<string, unknown>): SiteSettings {
  const given = isObject(body.settings) ? body.settings : {};
  const settings = parseSettings(given);
  if (!settings) throw new Refusal(400, "Some settings are missing or not valid", wrongSettings(given));
  return settings;
}

/** Add a site, and return its ID. */
export async function addSite(body: Record<string, unknown>): Promise<string> {
  const { key } = body;
  if (!isSiteKey(key)) throw new Refusal(400, "The key can have 1 to 64 letters a-z, digits and hyphens", ["key"]);
  const values = settingsValues(readInput(body));
  const id = crypto.randomUUID().replaceAll("-", "");
  const { meta } = await db().prepare(
    `INSERT INTO sites (id, public_key, ${SETTINGS_COLUMNS}) VALUES (?, ?, ${values.map(() => "?").join(", ")})
     ON CONFLICT (public_key) DO NOTHING`,
  ).bind(id, key, ...values).run();
  if (meta.changes === 0) throw new Refusal(409, "Another site already has this key", ["key"]);
  return id;
}

/** Replace a site's settings, and archive it or bring it back. */
export async function changeSite(id: string, body: Record<string, unknown>) {
  const values = settingsValues(readInput(body));
  if (typeof body.isArchived !== "boolean") throw new Refusal(400, "The request is not valid", ["isArchived"]);
  const { meta } = await db().prepare(
    `UPDATE sites SET (${SETTINGS_COLUMNS}) = (${values.map(() => "?").join(", ")}),
       archived_at = CASE WHEN ? THEN COALESCE(archived_at, ?) END WHERE id = ?`,
  ).bind(...values, Number(body.isArchived), now(), id).run();
  if (meta.changes === 0) throw new Refusal(404, "There is no such site");
}
