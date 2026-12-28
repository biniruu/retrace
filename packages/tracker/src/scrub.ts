import { cleanAddresses, cutAddress } from "@retrace/shared";

// The last step before an rrweb event is kept, so whatever rrweb lets through
// has to be removed here.

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Attributes such as a form's `action` can hold addresses without a host. */
const cleanAttribute = (value: unknown, allowed: readonly string[]) =>
  typeof value === "string" && /^(?!data:)(\.{0,2}\/\S*|\S*\?\S*=\S*)$/i.test(value) ? cutAddress(value, allowed) : value;

// These buttons and choices have a value set by the page, not by the visitor.
const OWN_VALUE = ["button", "submit", "reset", "image", "checkbox", "radio"];

/**
 * rrweb masks a field's current value. If the visitor has emptied a field that
 * arrived filled in, rrweb leaves the original value in the attribute.
 */
function maskField({ tagName, attributes }: Record<string, unknown>) {
  if (!isObject(attributes) || typeof attributes.value !== "string") return attributes;
  const type = String(attributes.type ?? "").toLowerCase();
  const isField = tagName === "textarea" || tagName === "select" || (tagName === "input" && !OWN_VALUE.includes(type));
  return isField ? { ...attributes, value: "*".repeat(attributes.value.length) } : attributes;
}

/** The event as JSON, with no field values, fragments or parameters other than allowed ones. */
export const stringifyEvent = (event: unknown, allowed: readonly string[] = []): string =>
  JSON.stringify(event, (key, value: unknown) => {
    if (typeof value === "string") return cleanAddresses(value, allowed);
    if (!isObject(value)) return value;
    if (key === "attributes") {
      return Object.fromEntries(Object.entries(value).map(([name, text]) => [name, cleanAttribute(text, allowed)]));
    }
    return "tagName" in value ? { ...value, attributes: maskField(value) } : value;
  });
