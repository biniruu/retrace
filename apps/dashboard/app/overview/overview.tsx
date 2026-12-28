"use client";

import { addDays, countDays } from "@retrace/shared";
import type { Stats, Table, TableRow, Totals } from "../../lib/stats-types";
import { formatCountry, formatDay, formatDuration, formatShare } from "../ui/format";
import { Frame, type View } from "../ui/frame";
import { useApi } from "../ui/use-api";
import { DailyChart } from "./chart";

export const OverviewPage = () => <Frame title="Overview">{(view) => <Overview {...view} />}</Frame>;

/** A figure is null when there is nothing to work it out from. */
type Tile = { label: string; note?: string; of(totals: Totals): number | null; format(value: number): string; isLowerBetter?: boolean };
const share = (part: number, whole: number) => (whole === 0 ? null : part / whole);
const count = (value: number) => value.toLocaleString();
const TILES: Tile[] = [
  { label: "Visits", of: (totals) => totals.visits, format: count },
  { label: "Page views", of: (totals) => totals.views, format: count },
  { label: "Known visitors", note: "Consented visitors only", of: (totals) => totals.visitors, format: count },
  { label: "Returning visits", note: "Consented visitors only", of: (totals) => share(totals.returning, totals.identified), format: formatShare },
  { label: "Pages per visit", of: (totals) => share(totals.views, totals.visits), format: (value) => value.toFixed(1) },
  { label: "Active time", note: "Median of recorded visits", of: (totals) => totals.medianActiveMs, format: formatDuration },
  { label: "Bounce rate", note: "Recorded visits only", of: (totals) => share(totals.bounces, totals.sessions), format: formatShare, isLowerBetter: true },
];

const formatDevice = (name: string | null) => (name ? name[0].toUpperCase() + name.slice(1) : "Unknown");
const TABLES: { name: Table; title: string; first: string; of?: string; format(name: string | null): string }[] = [
  { name: "pages", title: "Top pages", first: "Page", of: "Page views", format: (name) => name ?? "" },
  { name: "entries", title: "Entry pages", first: "Page", format: (name) => name ?? "" },
  { name: "referrers", title: "Referrers", first: "Site", format: (name) => name ?? "No referrer" },
  { name: "campaigns", title: "Campaigns", first: "Campaign", format: (name) => name ?? "" },
  { name: "countries", title: "Countries", first: "Country", format: formatCountry },
  { name: "devices", title: "Devices", first: "Device", format: formatDevice },
  { name: "browsers", title: "Browsers", first: "Browser", format: (name) => name ?? "Unknown" },
];

function Overview({ site, from, to }: View) {
  const { data, error } = useApi<Stats>(`/api/stats?${new URLSearchParams({ site: site.id, from, to })}`);
  if (error) return <p role="alert">{error}</p>;
  if (!data) return <p>Loading…</p>;
  const { current, previous, days, tables } = data;
  const length = countDays(from, to);
  return (
    <>
      <p className="hint">
        Compared with {length === 1 ? formatDay(addDays(from, -1)) : `${formatDay(addDays(from, -length))} to ${formatDay(addDays(from, -1))}`}.
      </p>
      <dl className="tiles">
        {TILES.map((tile) => <Figure key={tile.label} tile={tile} now={tile.of(current)} before={tile.of(previous)} />)}
      </dl>
      {current.anonymous > 0 && (
        <p className="warning">
          {formatShare(current.anonymous / current.visits)} of visits are anonymous: they were only counted, because the visitor did not agree to more.
          They are missing from active time, bounce rate, known visitors, browsers, recordings and heatmaps.
        </p>
      )}
      <DailyChart days={days} />
      <div className="tables">
        {TABLES.map(({ name, title, first, of, format }) => <Top key={name} title={title} first={first} of={of ?? "Visits"} rows={tables[name]} format={format} />)}
      </div>
    </>
  );
}

function Figure({ tile, now, before }: { tile: Tile; now: number | null; before: number | null }) {
  const change = now !== null && before ? now / before - 1 : null;
  const isBetter = change !== null && change !== 0 && change > 0 !== Boolean(tile.isLowerBetter);
  return (
    <div>
      <dt>{tile.label}</dt>
      <dd className="value">{now === null ? "–" : tile.format(now)}</dd>
      <dd className="hint">
        {change === null ? (before === null ? "No earlier data" : `Was ${tile.format(before)}`) : (
          <><span className={change === 0 ? undefined : isBetter ? "better" : "worse"}>{change > 0 ? "+" : ""}{Math.round(change * 100)}%</span> from {tile.format(before!)}</>
        )}
      </dd>
      {tile.note && <dd className="hint">{tile.note}</dd>}
    </div>
  );
}

function Top({ title, first, of, rows, format }: { title: string; first: string; of: string; rows: TableRow[]; format(name: string | null): string }) {
  const most = Math.max(...rows.map((row) => row.count), 1);
  return (
    <section>
      <h2>{title}</h2>
      {rows.length === 0 ? <p className="hint">None on these dates.</p> : (
        <table aria-label={title}>
          <thead><tr><th scope="col">{first}</th><th scope="col" className="number">{of}</th></tr></thead>
          <tbody>
            {rows.map(({ name, count }) => (
              <tr key={name}>
                <td><span className="bar" style={{ width: `${(count / most) * 100}%` }} /><span className="name">{format(name)}</span></td>
                <td className="number">{count.toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
