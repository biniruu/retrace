export const MAX_PATH_LENGTH = 2048;

/**
 * The path of a page address. The query string and fragment are dropped,
 * because either can hold personal data such as an email address.
 */
export const cleanPath = (address: string): string => new URL(address).pathname.slice(0, MAX_PATH_LENGTH);
