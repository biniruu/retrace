// `pnpm site add` and `pnpm site edit`: set up a tracked site until the
// dashboard has a page for it. Works on the local database unless told otherwise.
import { randomBytes } from "node:crypto";
import { parseArgs } from "node:util";
import {
  isSiteKey, readSettings, SETTINGS_COLUMNS, type SettingsRow, settingsValues, wrongSettings, type SiteSettings,
} from "../packages/shared/src/index.ts";
import { runSql } from "./local.ts";

const HELP = `pnpm site add  --key my-site --name "My site" --origin https://example.com --timezone Europe/London --consent split
pnpm site edit --key my-site [any setting to change]

  --key       Public name of the site, for the install snippet: a-z, 0-9 and hyphens
  --name      Name shown in the dashboard
  --origin    Address that may send data. Repeat it for more than one
  --timezone  Such as Europe/London
  --consent   record, split or consent. See SPEC.md section 5: do not use
              "record" for a site with visitors in the EU or UK
  --banner    JSON: text, acceptLabel, declineLabel, policyLabel, policyUrl, position, color
  --mask      Selector of text to mask. Repeat it for more than one
  --block     Selector of elements to leave out of recordings. Repeat it for more than one
  --param     Query parameter to keep in paths. Repeat it for more than one
  --archive   Stop accepting data for the site
  --restore   Accept it again
  --deployed  Change the real database, which RETRACE_D1_ID names, instead of the local one

With "edit", a repeated setting replaces the whole list.`;

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const { positionals: [action], values: given } = parseArgs({
  allowPositionals: true,
  options: {
    key: { type: "string" }, name: { type: "string" }, origin: { type: "string", multiple: true },
    timezone: { type: "string" }, consent: { type: "string" }, banner: { type: "string" },
    mask: { type: "string", multiple: true }, block: { type: "string", multiple: true },
    param: { type: "string", multiple: true }, archive: { type: "boolean" }, restore: { type: "boolean" },
    deployed: { type: "boolean", default: false },
  },
});
if (action !== "add" && action !== "edit") fail(HELP);
const { key, deployed } = given;
if (!isSiteKey(key)) fail("--key must be 1 to 64 letters a-z, digits and hyphens.");

const text = (value: string | number | null) => (value === null ? "NULL" : `'${String(value).replaceAll("'", "''")}'`);

const [stored] = runSql(`SELECT ${SETTINGS_COLUMNS} FROM sites WHERE public_key = ${text(key)}`, deployed) as SettingsRow[];
if (action === "add" && stored) fail(`There is already a site with the key "${key}".`);
if (action === "edit" && !stored) fail(`There is no site with the key "${key}".`);

const changes = {
  name: given.name, origins: given.origin, timezone: given.timezone, consentMode: given.consent,
  banner: given.banner === undefined ? undefined : JSON.parse(given.banner),
  maskSelectors: given.mask, blockSelectors: given.block, allowedParams: given.param,
};
// The consent mode has no default here, so that nobody records by accident.
const settings: Record<string, unknown> = stored
  ? readSettings(stored)
  : { banner: null, maskSelectors: [], blockSelectors: [], allowedParams: [] };
for (const [name, value] of Object.entries(changes)) if (value !== undefined) settings[name] = value;

const wrong = wrongSettings(settings);
if (wrong.length > 0) fail(`Missing or not valid: ${wrong.join(", ")}\n\n${HELP}`);

const values = settingsValues(settings as SiteSettings).map(text);
if (action === "add") {
  const id = randomBytes(16).toString("hex");
  runSql(`INSERT INTO sites (id, public_key, ${SETTINGS_COLUMNS}) VALUES (${text(id)}, ${text(key)}, ${values.join(", ")})`, deployed);
} else {
  runSql(`UPDATE sites SET (${SETTINGS_COLUMNS}) = (${values.join(", ")}) WHERE public_key = ${text(key)}`, deployed);
}
if (given.archive || given.restore) {
  runSql(`UPDATE sites SET archived_at = ${given.archive ? Date.now() : "NULL"} WHERE public_key = ${text(key)}`, deployed);
}
console.log(`${action === "add" ? "Added" : "Changed"} "${key}" in the ${deployed ? "deployed" : "local"} database.`);
