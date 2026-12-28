/**
 * Whether the browser understands a CSS selector. The added part has to match
 * too, because an unclosed bracket or quote is no error but swallows what follows.
 */
export function isValidSelector(selector: string): boolean {
  try {
    return document.createElement("retrace-check").matches(`${selector}, retrace-check`);
  } catch {
    return false;
  }
}
