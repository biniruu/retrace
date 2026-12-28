import { type Check, oneOf, orNull, shape, textUpTo } from "./check.ts";
import { isEventName, MAX_SELECTOR_LENGTH } from "./events.ts";

export type ConsentMode = "record" | "split" | "consent";
export type BannerPosition = "bottom" | "bottom-left" | "bottom-right";

export type Banner = {
  text: string;
  acceptLabel: string;
  declineLabel: string;
  policyLabel: string;
  policyUrl: string | null;
  position: BannerPosition;
  /** Accent color, as #rrggbb. */
  color: string;
};

/** What the owner can set for a site. */
export type SiteSettings = {
  name: string;
  /** Addresses that may send data, such as `https://www.example.com`. */
  origins: string[];
  timezone: string;
  consentMode: ConsentMode;
  /** The default banner is used without one. */
  banner: Banner | null;
  maskSelectors: string[];
  blockSelectors: string[];
  /** Names of query parameters to keep in paths. */
  allowedParams: string[];
};

export type ClickEventRule = { name: string; selector: string };

/** The answer to `GET /v1/config/:siteKey`. Anyone can read it. */
export type SiteConfig = Pick<SiteSettings, "consentMode" | "maskSelectors" | "blockSelectors" | "allowedParams"> & {
  banner: Banner;
  clickEvents: ClickEventRule[];
};

const defaultText: { [Mode in ConsentMode]: string } = {
  record: "We record how this site is used, to improve it. What you type is never recorded. You can opt out at any time.",
  split: "May we record how you use this site, to improve it? What you type is never recorded.",
  consent: "May we record how you use this site, to improve it? What you type is never recorded.",
};

export const defaultBanner = (mode: ConsentMode): Banner => ({
  text: defaultText[mode],
  acceptLabel: "Accept",
  declineLabel: "Decline",
  policyLabel: "Privacy policy",
  policyUrl: null,
  position: "bottom",
  color: "#1f5f3a",
});

const listOf = <T>(check: Check<T>, max: number, min = 0): Check<T[]> => (value): value is T[] =>
  Array.isArray(value) && value.length >= min && value.length <= max && value.every(check);

const isWebAddress = (value: unknown): value is string =>
  typeof value === "string" && value.length <= 2048 && /^https?:\/\//.test(value) && URL.canParse(value);

export const isOrigin = (value: unknown): value is string => isWebAddress(value) && new URL(value).origin === value;

export const isTimeZone = (value: unknown): value is string => {
  if (typeof value !== "string") return false;
  try {
    // Offsets such as "+09:00" are accepted here too, but know no daylight saving.
    return /^[A-Z]/.test(value) && Boolean(new Intl.DateTimeFormat("en", { timeZone: value }));
  } catch {
    return false;
  }
};

const isBanner = (value: unknown): value is Banner => parseBanner(value) !== null;

export const parseBanner = shape<Banner>({
  text: textUpTo(500), acceptLabel: textUpTo(40), declineLabel: textUpTo(40), policyLabel: textUpTo(60),
  policyUrl: orNull(isWebAddress), position: oneOf("bottom", "bottom-left", "bottom-right"),
  color: (value): value is string => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value),
});

const isSelector = textUpTo(MAX_SELECTOR_LENGTH);

const fields: { [Name in keyof SiteSettings]: Check<SiteSettings[Name]> } = {
  name: textUpTo(100),
  origins: listOf(isOrigin, 10, 1),
  timezone: isTimeZone,
  consentMode: oneOf("record", "split", "consent"),
  banner: orNull(isBanner),
  maskSelectors: listOf(isSelector, 50),
  blockSelectors: listOf(isSelector, 50),
  allowedParams: listOf(textUpTo(64), 50),
};

/** The names of the settings that are missing or not valid. */
export const wrongSettings = (value: Record<string, unknown>) =>
  (Object.keys(fields) as (keyof SiteSettings)[]).filter((name) => !fields[name](value[name]));

/** The settings alone, or null if any of them is missing or not valid. */
export function parseSettings(value: unknown): SiteSettings | null {
  const settings = shape<SiteSettings>(fields)(value);
  return settings && { ...settings, banner: settings.banner && parseBanner(settings.banner) };
}

export const parseClickEventRule = shape<ClickEventRule>({ name: isEventName, selector: isSelector });

/** A row of the `sites` table, as far as it holds settings. */
export type SettingsRow = {
  name: string; origins: string; timezone: string; consent_mode: ConsentMode; banner: string | null;
  mask_selectors: string; block_selectors: string; allowed_params: string;
};

export const SETTINGS_COLUMNS =
  "name, origins, timezone, consent_mode, banner, mask_selectors, block_selectors, allowed_params";

export const readSettings = (row: SettingsRow): SiteSettings => ({
  name: row.name,
  origins: JSON.parse(row.origins),
  timezone: row.timezone,
  consentMode: row.consent_mode,
  banner: row.banner === null ? null : JSON.parse(row.banner),
  maskSelectors: JSON.parse(row.mask_selectors),
  blockSelectors: JSON.parse(row.block_selectors),
  allowedParams: JSON.parse(row.allowed_params),
});

/** The reverse, with values in the order of `SETTINGS_COLUMNS`. */
export const settingsValues = (settings: SiteSettings): (string | null)[] => [
  settings.name, JSON.stringify(settings.origins), settings.timezone, settings.consentMode,
  settings.banner && JSON.stringify(settings.banner), JSON.stringify(settings.maskSelectors),
  JSON.stringify(settings.blockSelectors), JSON.stringify(settings.allowedParams),
];
