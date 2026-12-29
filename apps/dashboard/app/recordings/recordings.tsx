"use client";

import type { SessionRow } from "../../lib/session-types";
import { formatCountry, formatDuration, formatTime } from "../ui/format";
import { Frame, type View } from "../ui/frame";
import { Scroll } from "../ui/scroll";
import { useApi } from "../ui/use-api";
import { Filters, filtersIn } from "./filters";

export const RecordingsPage = () => <Frame title="Recordings">{(view) => <Recordings {...view} />}</Frame>;

const SIGNALS = [["rage", "rage click"], ["dead", "dead click"], ["quick", "quick back"]] as const;

function Recordings(view: View) {
  const { site, from, to, query, setQuery } = view;
  const filters = filtersIn(query);
  const before = query.get("before");
  const { data, error } = useApi<{ sessions: SessionRow[]; next: string | null }>(
    `/api/sessions?${new URLSearchParams({ site: site.id, from, to, ...filters, ...(before && { before }) })}`,
  );
  return (
    <>
      <Filters query={query} setQuery={setQuery} shown={data?.sessions ?? []} />
      {error && <p role="alert">{error}</p>}
      {!data && !error && <p>Loading…</p>}
      {data && data.sessions.length === 0 && (
        <p>No visits match{Object.keys(filters).length > 0 ? " these filters and dates" : " these dates"}. Visits are listed here for 30 days.</p>
      )}
      {data && data.sessions.length > 0 && <SessionTable sessions={data.sessions} filters={filters} {...view} />}
      {data && (before || data.next) && (
        <nav className="actions" aria-label="Pages of the list">
          {before && <button type="button" onClick={() => setQuery({ before: null })}>Newest</button>}
          {data.next && <button type="button" onClick={() => { setQuery({ before: data.next }); scrollTo(0, 0); }}>Older</button>}
        </nav>
      )}
    </>
  );
}

function SessionTable({ sessions, filters, site, link }: View & { sessions: SessionRow[]; filters: Record<string, string> }) {
  return (
    <Scroll label="List of visits">
      <table>
        <thead>
          <tr>
            {["Time", "Country", "Device", "Entry page", "Pages", "Active", "Signals", "Replay"].map((name) => <th key={name} scope="col">{name}</th>)}
          </tr>
        </thead>
        <tbody>
          {sessions.map((session) => (
            <tr key={session.id}>
              <td>{formatTime(session.startedAt, site.timezone)}{session.isReturning > 0 && <small> returning</small>}</td>
              <td>{formatCountry(session.country)}</td>
              <td>{session.device}</td>
              <td>{session.entryPath}</td>
              <td>{session.pageviews}</td>
              <td>{formatDuration(session.activeMs)}</td>
              <td>
                {SIGNALS.filter(([name]) => session[name] > 0).map(([name, label]) => (
                  <span key={name} className="signal">{session[name]} {label}{session[name] > 1 && "s"}</span>
                ))}
              </td>
              <td>{session.chunks > 0 ? <a href={link("/replay", { ...filters, session: session.id })}>Watch</a> : "Not recorded"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Scroll>
  );
}
