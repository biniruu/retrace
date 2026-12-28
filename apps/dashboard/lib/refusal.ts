import { countDays, isDay, isObject } from "@retrace/shared";

/** Thrown by a route to answer with an error that the page can show. `fields` are the names of wrong inputs. */
export class Refusal extends Error {
  constructor(readonly status: number, message: string, readonly fields: string[] = []) {
    super(message);
  }
}

const MAX_DAYS = 400;

export type Range = { siteId: string; from: string; to: string };

export function readSite(params: URLSearchParams): string {
  const siteId = params.get("site");
  if (!siteId || siteId.length > 64) throw new Refusal(400, "Choose a site", ["site"]);
  return siteId;
}

/** The site and dates that a request is about. */
export function readRange(params: URLSearchParams): Range {
  const siteId = readSite(params);
  const [from, to] = [params.get("from"), params.get("to")];
  if (!isDay(from) || !isDay(to) || from > to || countDays(from, to) > MAX_DAYS) {
    throw new Refusal(400, "Choose a valid date range", ["from", "to"]);
  }
  return { siteId, from, to };
}

export async function readBody(request: Request): Promise<Record<string, unknown>> {
  const body: unknown = await request.json().catch(() => null);
  if (!isObject(body)) throw new Refusal(400, "The request is not valid");
  return body;
}
