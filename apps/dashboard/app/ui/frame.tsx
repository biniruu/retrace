"use client";

import { addDays, dayIn, isDay } from "@retrace/shared";
import type { ReactNode } from "react";
import type { Site } from "../../lib/sites";
import { useApi } from "./use-api";
import { changed, type Changes, useQuery } from "./use-query";
import { now } from "../../lib/now";

const PAGES = [["/", "Overview"], ["/recordings", "Recordings"], ["/heatmaps", "Heatmaps"], ["/events", "Events"], ["/funnels", "Funnels"], ["/sites", "Sites"]] as const;

/** How many days each range covers, today included. */
const RANGES = [["today", "Today", 1], ["7d", "Last 7 days", 7], ["30d", "Last 30 days", 30], ["90d", "Last 90 days", 90], ["12m", "Last 12 months", 365]] as const;
const DEFAULT_RANGE = "30d";

export type View = {
  site: Site;
  sites: Site[];
  ingestOrigin: string;
  reloadSites(): void;
  /** Dates in the site's time zone, both included. */
  from: string;
  to: string;
  query: URLSearchParams;
  /** Change the address, and with it the page. Null takes a parameter out. */
  setQuery(changes: Changes): void;
  /** An address with the same site and dates. */
  link(path: string, more?: Changes): string;
};

function rangeOf(query: URLSearchParams, today: string) {
  const [from, to] = [query.get("from"), query.get("to")];
  if (query.get("range") === "custom" && isDay(from) && isDay(to) && from <= to) return { range: "custom", from, to };
  const [range, , days] = RANGES.find(([name]) => name === query.get("range")) ?? RANGES.find(([name]) => name === DEFAULT_RANGE)!;
  return { range, from: addDays(today, 1 - days), to: today };
}

/** What links to other pages take along. */
function shared(query: URLSearchParams) {
  const kept = new URLSearchParams();
  for (const name of ["site", "range", "from", "to"]) {
    const value = query.get(name);
    if (value !== null) kept.set(name, value);
  }
  return kept;
}

type Props = {
  title: string;
  /** Leave the date range out, on pages where it changes nothing. */
  hasRange?: boolean;
  /** Shown in place of the page while there are no sites. */
  empty?(view: Pick<View, "ingestOrigin" | "reloadSites" | "setQuery">): ReactNode;
  children(view: View): ReactNode;
};

/** The parts that every page shares: navigation, the site and the dates. What is chosen is in the address. */
export function Frame({ title, hasRange = true, empty, children }: Props) {
  const { query, setQuery } = useQuery();
  const { data, error, reload } = useApi<{ sites: Site[]; ingestOrigin: string }>("/api/sites");

  const link = (path: string, more: Changes = {}) => {
    const params = changed(shared(query ?? new URLSearchParams()), more).toString();
    return params ? `${path}?${params}` : path;
  };
  // A place in a list means nothing for another site or other dates.
  const choose = (changes: Changes) => setQuery({ ...changes, before: null });
  const site = data?.sites.find(({ id }) => id === query?.get("site")) ?? data?.sites[0];
  const today = site && dayIn(site.timezone, now());
  const chosen = query && today ? rangeOf(query, today) : undefined;

  let content: ReactNode;
  if (error) content = <p role="alert">{error}</p>;
  else if (!data || !query) content = <p>Loading…</p>;
  else if (!site || !chosen) {
    content = empty?.({ ingestOrigin: data.ingestOrigin, reloadSites: reload, setQuery }) ?? <p>There are no sites yet. <a href="/sites">Add your first site</a>.</p>;
  } else {
    content = children({
      site, sites: data.sites, ingestOrigin: data.ingestOrigin, reloadSites: reload, from: chosen.from, to: chosen.to, query, setQuery, link,
    });
  }

  return (
    <>
      <header className="top">
        <strong className="brand">Retrace</strong>
        <nav aria-label="Pages">
          {PAGES.map(([path, name]) => (
            <a key={path} href={link(path)} aria-current={name === title ? "page" : undefined} suppressHydrationWarning>{name}</a>
          ))}
        </nav>
        {site && chosen && data && (
          <div className="controls">
            <label>
              Site
              <select value={site.id} onChange={(e) => choose({ site: e.target.value })}>
                {data.sites.map(({ id, name, isArchived }) => <option key={id} value={id}>{name}{isArchived && " (archived)"}</option>)}
              </select>
            </label>
            {hasRange && (
              <label>
                Dates
                <select
                  value={chosen.range}
                  onChange={(e) => choose(e.target.value === "custom"
                    ? { range: "custom", from: chosen.from, to: chosen.to }
                    : { range: e.target.value, from: null, to: null })}
                >
                  {RANGES.map(([name, label]) => <option key={name} value={name}>{label}</option>)}
                  <option value="custom">Custom</option>
                </select>
              </label>
            )}
            {hasRange && chosen.range === "custom" && (["from", "to"] as const).map((end) => (
              <label key={end}>
                {end === "from" ? "From" : "To"}
                <input
                  type="date" value={chosen[end]} required
                  min={end === "to" ? chosen.from : addDays(chosen.to, -365)} max={end === "from" ? chosen.to : today}
                  onChange={(e) => { if (e.target.validity.valid) choose({ [end]: e.target.value }); }}
                />
              </label>
            ))}
          </div>
        )}
      </header>
      <main>
        <h1>{title}</h1>
        {content}
      </main>
    </>
  );
}
