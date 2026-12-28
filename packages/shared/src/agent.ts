// The user agent is reduced to these few words, and is never stored itself.

export type Device = "mobile" | "tablet" | "desktop";

export const TABLET_MIN_PX = 768;
export const DESKTOP_MIN_PX = 1024;

export const deviceOf = (viewportWidth: number): Device =>
  viewportWidth < TABLET_MIN_PX ? "mobile" : viewportWidth < DESKTOP_MIN_PX ? "tablet" : "desktop";

type Rule = [name: string, pattern: RegExp];

const firstMatch = (rules: Rule[], userAgent: string) =>
  rules.find(([, pattern]) => pattern.test(userAgent))?.[0] ?? "Other";

// Browsers also name the ones they imitate, so the most specific come first.
const BROWSERS: Rule[] = [
  ["Edge", /\bEdg(e|A|iOS)?\//],
  ["Opera", /\b(OPR|OPiOS|OPX|OPT)\//],
  ["Samsung Internet", /\bSamsungBrowser\//],
  ["Firefox", /\b(Firefox|FxiOS)\//],
  ["Chrome", /\b(Chrome|CriOS|Chromium)\//],
  ["Safari", /\bVersion\/[\d.]+.* Safari\//],
];

const SYSTEMS: Rule[] = [
  ["iOS", /\b(iPhone|iPad|iPod)\b/],
  ["Android", /\bAndroid\b/],
  ["Windows", /\bWindows\b/],
  ["ChromeOS", /\bCrOS\b/],
  // An iPad that asks for desktop pages also says this, and cannot be told apart.
  ["macOS", /\bMacintosh\b/],
  ["Linux", /\bLinux\b/],
];

export const browserOf = (userAgent: string) => firstMatch(BROWSERS, userAgent);
export const systemOf = (userAgent: string) => firstMatch(SYSTEMS, userAgent);

// Cubot is a make of phone. The names after "bot" are those without that word.
const BOTS =
  /(?<!cu)bot(?![a-z])|crawl|spider|slurp|headless|lighthouse|page ?speed|gtmetrix|pingdom|uptime|facebookexternalhit|whatsapp|embedly|bingpreview|google-(read-aloud|inspectiontool|extended)|mediapartners|phantomjs|puppeteer|playwright|selenium|curl\/|wget\/|python|go-http-client|java\/|okhttp|axios|scrapy|archive\.org|ahrefs|semrush/i;

export const isBot = (userAgent: string) => userAgent === "" || BOTS.test(userAgent);
