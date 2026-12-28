export const MAX_PATH_LENGTH = 2048;

/**
 * The path of a page address. The query string and fragment are dropped,
 * because either can hold personal data such as an email address.
 */
export const cleanPath = (address: string): string => new URL(address).pathname.slice(0, MAX_PATH_LENGTH);

/** Cut an address at its query string or fragment, whichever comes first. */
export const cutAddress = (address: string): string => address.replace(/[?#].*/s, "");

/** Remove the query string and fragment from every web address in a text or style sheet. */
export function cleanAddresses(text: string): string {
  if (/^(https?|wss?|ftp|file):\/\/\S*$/i.test(text)) return cutAddress(text);
  return text
    .replace(/url\(\s*(["']?)(.*?)\1\s*\)/gis, (match, quote: string, address: string) =>
      // Data addresses hold the file itself, and "#id" points inside the page.
      /^(data:|blob:|#)/i.test(address) ? match : `url(${quote}${cutAddress(address)}${quote})`)
    .replace(/\b(https?|wss?):\/\/[^\s"'<>)]+/gi, cutAddress);
}
