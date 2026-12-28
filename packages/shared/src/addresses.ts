import type { Source } from "./events.ts";

export const MAX_PATH_LENGTH = 2048;
const MAX_UTM_LENGTH = 200;

const parse = (address: string, base?: string): URL | null => (URL.canParse(address, base) ? new URL(address, base) : null);

const isUtm = (name: string) => name.toLowerCase().startsWith("utm_");

/** The parts of a query string whose names are allowed, exactly as they were written. */
function keepParams(query: string, keep: (name: string) => boolean): string {
  const kept = query.split("&").filter((part) => {
    // Decodes the name as a browser would, so that `%65mail` is seen as `email`.
    const [name] = new URLSearchParams(part).keys();
    return name !== undefined && keep(name);
  });
  return kept.length > 0 ? `?${kept.join("&")}` : "";
}

/**
 * The path of a page address, with only the parameters allowed for the site.
 * Anything else in the query string, and the fragment, can hold personal data
 * such as an email address. Campaign parameters are stored separately.
 */
export function cleanPath(address: string, allowed: readonly string[] = []): string {
  const url = parse(address);
  if (!url) return "/";
  const path = url.pathname + keepParams(url.search.slice(1), (name) => allowed.includes(name));
  // Too long to keep whole: better without parameters than with half of one.
  return path.length <= MAX_PATH_LENGTH ? path : url.pathname.slice(0, MAX_PATH_LENGTH);
}

const siteHost = (url: URL) => url.host.replace(/^www\./, "");

/** Whether a page was reached from another page of the same site. */
export function cameFromInside(address: string, referrer: string): boolean {
  const [page, from] = [parse(address), parse(referrer)];
  return page !== null && from !== null && siteHost(page) === siteHost(from);
}

/** Where a visitor came from: the host of another site, and the campaign parameters. */
export function sourceOf(address: string, referrer: string): Source {
  const page = parse(address);
  const from = parse(referrer);
  const isExternal = from && /^https?:$/.test(from.protocol) && !cameFromInside(address, referrer);
  const utm = (name: string) => page?.searchParams.get(name)?.trim().slice(0, MAX_UTM_LENGTH) || null;
  return {
    referrerHost: isExternal ? from.host.slice(0, 255) : null,
    utmSource: utm("utm_source"),
    utmMedium: utm("utm_medium"),
    utmCampaign: utm("utm_campaign"),
  };
}

/** Cut an address at its fragment, and drop the parameters that are not allowed or `utm_*`. */
export const cutAddress = (address: string, allowed: readonly string[] = []): string =>
  address.replace(/#.*/s, "").replace(/\?(.*)/s, (_, query: string) =>
    keepParams(query, (name) => isUtm(name) || allowed.includes(name)));

/** Do the same to every web address in a text or style sheet. */
export function cleanAddresses(text: string, allowed: readonly string[] = []): string {
  const cut = (address: string) => cutAddress(address, allowed);
  if (/^(https?|wss?|ftp|file):\/\/\S*$/i.test(text)) return cut(text);
  return text
    .replace(/url\(\s*(["']?)(.*?)\1\s*\)/gis, (match, quote: string, address: string) =>
      // Data addresses hold the file itself, and "#id" points inside the page.
      /^(data:|blob:|#)/i.test(address) ? match : `url(${quote}${cut(address)}${quote})`)
    .replace(/\b(https?|wss?):\/\/[^\s"'<>)]+/gi, cut);
}
