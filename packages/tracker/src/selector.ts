import { MAX_SELECTOR_LENGTH } from "@retrace/shared";

/** Matches nothing, so the heatmap falls back to the position on the page. */
export const NO_SELECTOR = ":not(*)";

// Made up afresh on each load, or perhaps about a person.
const isStable = (id: string) => id.length <= 100 && !/[:@]|\d{3,}/.test(id);

/**
 * A selector for this element alone, from its ancestors' tags and positions, or
 * from the nearest unique ID. It holds no text, value or class. Counting by
 * type survives rrweb's snapshots, where <script> becomes <noscript>.
 */
export function selectorOf(element: Element): string {
  const parts: string[] = [];
  for (let node: Element | null = element; node; node = node.parentElement) {
    // Not `node.id`: in a form, that can be a field named "id".
    const id = node.getAttribute("id");
    if (id && isStable(id)) {
      const selector = `#${CSS.escape(id)}`;
      if (document.querySelectorAll(selector).length === 1) {
        parts.unshift(selector);
        break;
      }
    }
    const name = CSS.escape(node.localName);
    if (node === document.body || !node.parentElement) {
      parts.unshift(name);
      break;
    }
    const twins = [...node.parentElement.children].filter((child) => child.localName === (node as Element).localName);
    parts.unshift(twins.length > 1 ? `${name}:nth-of-type(${twins.indexOf(node) + 1})` : name);
  }
  const selector = parts.join(" > ");
  return selector.length <= MAX_SELECTOR_LENGTH ? selector : NO_SELECTOR;
}
