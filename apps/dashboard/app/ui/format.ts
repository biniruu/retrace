/** A moment in the site's time zone. */
export const formatTime = (ms: number, timeZone: string) =>
  new Date(ms).toLocaleString(undefined, { timeZone, dateStyle: "medium", timeStyle: "short" });

export function formatBytes(bytes: number): string {
  const units = ["bytes", "KB", "MB", "GB"];
  const power = bytes < 1000 ? 0 : Math.min(3, Math.floor(Math.log10(bytes) / 3));
  const value = bytes / 1000 ** power;
  return `${value.toLocaleString(undefined, { maximumFractionDigits: value < 10 && power > 0 ? 1 : 0 })} ${units[power]}`;
}
