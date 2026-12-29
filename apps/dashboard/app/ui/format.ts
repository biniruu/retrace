/** A moment in the site's time zone. */
export const formatTime = (ms: number, timeZone: string) =>
  new Date(ms).toLocaleString(undefined, { timeZone, dateStyle: "medium", timeStyle: "short" });

export function formatBytes(bytes: number): string {
  const units = ["bytes", "KB", "MB", "GB"];
  const power = bytes < 1000 ? 0 : Math.min(3, Math.floor(Math.log10(bytes) / 3));
  const value = bytes / 1000 ** power;
  return `${value.toLocaleString(undefined, { maximumFractionDigits: value < 10 && power > 0 ? 1 : 0 })} ${units[power]}`;
}

/** A number with its noun, as in "1 click" and "1,200 clicks". */
export const formatCount = (count: number, noun: string) => `${count.toLocaleString()} ${noun}${count === 1 ? "" : "s"}`;

/** A share from 0 to 1, as a percentage. */
export const formatShare = (share: number) => `${(share * 100).toFixed(share > 0 && share < 0.1 ? 1 : 0)}%`;

/** A date written as YYYY-MM-DD. */
export const formatDay = (day: string, length: "short" | "medium" = "medium") =>
  new Date(day).toLocaleDateString(undefined, { timeZone: "UTC", ...(length === "short" ? { month: "short", day: "numeric" } : { dateStyle: "medium" }) });

/** Minutes and seconds, as in 4:05. */
export function formatDuration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** A device type, for people. */
export const formatDevice = (name: string | null) => (name ? name[0].toUpperCase() + name.slice(1) : "Unknown");

const countries = new Intl.DisplayNames(undefined, { type: "region" });
/** The name of a country, from its two letters. */
export function formatCountry(code: string | null): string {
  return code === null ? "Unknown" : (countries.of(code) ?? code);
}
