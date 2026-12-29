import type { FormEvent } from "react";
import type { SessionRow } from "../../lib/session-types";
import { formatCountry } from "../ui/format";
import type { View } from "../ui/frame";

/** The parameters of the recordings list. `lib/filters.ts` reads the same names. */
export const FILTERS = ["path", "device", "country", "referrer", "min", "max", "returning", "rage", "dead", "quick", "funnel", "stopped"] as const;

export const filtersIn = (query: URLSearchParams) =>
  Object.fromEntries(FILTERS.flatMap((name) => (query.get(name) ? [[name, query.get(name)!]] : [])));

const unique = <T,>(values: (T | null)[]) => [...new Set(values.filter((value) => value !== null))].sort() as T[];

/** `shown` are the sessions in the list now, which give the suggestions. */
export function Filters({ query, setQuery, shown }: Pick<View, "query" | "setQuery"> & { shown: SessionRow[] }) {
  const active = filtersIn(query);
  // The step belongs to the funnel.
  const count = Object.keys(active).filter((name) => name !== "stopped").length;

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim() || null;
    const chosen = Object.fromEntries(FILTERS.map((name) => [name, name === "country" ? (text(name)?.toUpperCase() ?? null) : text(name)]));
    setQuery({ before: null, ...chosen, ...(!chosen.funnel && { stopped: null }) });
  }
  const clear = () => setQuery({ before: null, ...Object.fromEntries(FILTERS.map((name) => [name, null])) });

  return (
    <details className="filters" open={count > 0}>
      <summary>Filters{count > 0 && ` (${count})`}</summary>
      {/* A new form whenever the filters change, so that it shows them. */}
      <form key={JSON.stringify(active)} onSubmit={apply}>
        <label>Page visited<input name="path" list="paths" placeholder="/blog/*" pattern="[\/*][^*]*\*?[^*]*" title="A path, with one * at most" defaultValue={active.path} /></label>
        <datalist id="paths">{unique(shown.map((row) => row.entryPath)).map((path) => <option key={path} value={path} />)}</datalist>
        <label>
          Device
          <select name="device" defaultValue={active.device ?? ""}>
            <option value="">Any</option><option value="desktop">Desktop</option><option value="tablet">Tablet</option><option value="mobile">Mobile</option>
          </select>
        </label>
        <label>Country code<input name="country" list="countries" size={6} pattern="[A-Za-z]{2}" title="Two letters, such as NL" defaultValue={active.country} /></label>
        <datalist id="countries">{unique(shown.map((row) => row.country)).map((code) => <option key={code} value={code}>{formatCountry(code)}</option>)}</datalist>
        <label>Referrer<input name="referrer" list="referrers" placeholder="www.example.com" defaultValue={active.referrer} /></label>
        <datalist id="referrers"><option value="none">No referrer</option>{unique(shown.map((row) => row.referrer)).map((host) => <option key={host} value={host} />)}</datalist>
        <label>Active for at least<span><input name="min" type="number" min={0} max={99999} defaultValue={active.min} /> seconds</span></label>
        <label>Active for at most<span><input name="max" type="number" min={0} max={99999} defaultValue={active.max} /> seconds</span></label>
        <label>
          Visitor
          <select name="returning" defaultValue={active.returning ?? ""}>
            <option value="">Any</option><option value="1">Returning</option><option value="0">Not known to return</option>
          </select>
        </label>
        <fieldset>
          <legend>With</legend>
          {([["rage", "Rage clicks"], ["dead", "Dead clicks"], ["quick", "Quick backs"]] as const).map(([name, label]) => (
            <label key={name}><input type="checkbox" name={name} value="1" defaultChecked={active[name] === "1"} />{label}</label>
          ))}
        </fieldset>
        {active.funnel && (
          <fieldset>
            <legend>Funnel</legend>
            <label><input type="checkbox" name="funnel" value={active.funnel} defaultChecked />Stopped after step {active.stopped}</label>
            <input type="hidden" name="stopped" value={active.stopped} />
          </fieldset>
        )}
        <p className="actions">
          <button type="submit" className="primary">Apply</button>
          {count > 0 && <button type="button" onClick={clear}>Clear all</button>}
        </p>
      </form>
    </details>
  );
}
