import { type FunnelStep, isPathPattern, MAX_FUNNEL_STEPS, MIN_FUNNEL_STEPS } from "@retrace/shared";
import { type FormEvent, useState } from "react";
import type { ClickEvent, EventCount } from "../../lib/event-types";
import type { Funnel } from "../../lib/funnel-types";
import type { HeatmapPage } from "../../lib/heatmap-types";
import type { View } from "../ui/frame";
import { ApiError, send, useApi } from "../ui/use-api";

type Props = { view: View; funnel?: Funnel; onSaved(id: string): void; onCancel(): void };
type Row = { key: number; step: FunnelStep };

let keys = 0;
const newRow = (step: FunnelStep = { type: "page", path: "" }): Row => ({ key: keys++, step });
/** An event as the value of an option. */
const toValue = ({ source, name }: { source: string; name: string }) => `${source} ${name}`;

/** Create a funnel, or change one. */
export function FunnelForm({ view: { site, from, to }, funnel, onSaved, onCancel }: Props) {
  const range = new URLSearchParams({ site: site.id, from, to });
  const pages = useApi<{ pages: HeatmapPage[] }>(`/api/heatmap/pages?${range}`).data?.pages ?? [];
  const seen = useApi<{ events: EventCount[] }>(`/api/events?${range}`).data?.events ?? [];
  const rules = useApi<{ clickEvents: ClickEvent[] }>(`/api/click-events?${new URLSearchParams({ site: site.id })}`).data?.clickEvents ?? [];
  const [name, setName] = useState(funnel?.name ?? "");
  const [rows, setRows] = useState<Row[]>(() => funnel?.steps.map(newRow) ?? [newRow(), newRow()]);
  const [problem, setProblem] = useState<string>();
  const [isSaving, setIsSaving] = useState(false);

  const change = (key: number, step: FunnelStep) => setRows(rows.map((row) => (row.key === key ? { key, step } : row)));
  function move(i: number, by: number) {
    const next = [...rows];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    setRows(next);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (isSaving) return;
    const steps = rows.map(({ step }) => (step.type === "page" ? { ...step, path: step.path.trim() } : step));
    const wrong = steps.findIndex((step) => (step.type === "page" ? !isPathPattern(step.path) : !step.name));
    if (wrong >= 0) return setProblem(`Step ${wrong + 1} needs ${steps[wrong].type === "page" ? "a path that starts with /, with one * at most" : "an event"}.`);
    setIsSaving(true);
    setProblem(undefined);
    try {
      const body = { name: name.trim(), steps };
      if (funnel) await send("PUT", `/api/funnels/${funnel.id}`, body);
      onSaved(funnel?.id ?? (await send<{ id: string }>("POST", `/api/funnels?${new URLSearchParams({ site: site.id })}`, body)).id);
    } catch (e) {
      setProblem(e instanceof ApiError ? e.message : "The funnel could not be saved. Try again.");
      setIsSaving(false);
    }
  }

  return (
    <section aria-labelledby="funnel-form">
      <h2 id="funnel-form">{funnel ? "Edit the funnel" : "Create a funnel"}</h2>
      <form className="form" onSubmit={save}>
        <label className="field"><span>Name</span><input value={name} onChange={(e) => setName(e.target.value)} required maxLength={100} autoFocus /></label>
        <p className="hint">Steps must be taken in this order. Other pages and events may come in between. In a path, one <code>*</code> stands for any text, as in <code>/blog/*</code>.</p>
        {rows.map(({ key, step }, i) => (
          <fieldset key={key}>
            <legend>Step {i + 1}</legend>
            <div className="toolbar">
              <label>
                Kind
                <select value={step.type} onChange={(e) => change(key, e.target.value === "page" ? { type: "page", path: "" } : { type: "event", source: "code", name: "" })}>
                  <option value="page">Page</option><option value="event">Event</option>
                </select>
              </label>
              {step.type === "page" ? (
                <label>Path<input value={step.path} onChange={(e) => change(key, { type: "page", path: e.target.value })} list="funnel-paths" placeholder="/pricing" required maxLength={500} /></label>
              ) : (
                <EventPicker step={step} known={[...seen, ...rules.map((rule) => ({ source: "click" as const, name: rule.name }))]} onChange={(next) => change(key, next)} />
              )}
            </div>
            <p className="actions">
              <button type="button" disabled={i === 0} aria-label={`Move step ${i + 1} up`} onClick={() => move(i, -1)}>Up</button>
              <button type="button" disabled={i === rows.length - 1} aria-label={`Move step ${i + 1} down`} onClick={() => move(i, 1)}>Down</button>
              <button type="button" disabled={rows.length <= MIN_FUNNEL_STEPS} aria-label={`Remove step ${i + 1}`} onClick={() => setRows(rows.filter((row) => row.key !== key))}>Remove</button>
            </p>
          </fieldset>
        ))}
        <datalist id="funnel-paths">{[...new Set(pages.map(({ path }) => path))].map((path) => <option key={path} value={path} />)}</datalist>
        <p><button type="button" disabled={rows.length >= MAX_FUNNEL_STEPS} onClick={() => setRows([...rows, newRow()])}>Add a step</button></p>
        {problem && <p role="alert">{problem}</p>}
        <p className="actions">
          <button type="submit" className="primary" disabled={isSaving}>Save</button>
          <button type="button" onClick={onCancel}>Cancel</button>
        </p>
      </form>
    </section>
  );
}

type EventStep = Extract<FunnelStep, { type: "event" }>;

function EventPicker({ step, known, onChange }: { step: EventStep; known: Pick<EventStep, "source" | "name">[]; onChange(step: EventStep): void }) {
  // The chosen one stays, even if it did not happen on these dates.
  const options = new Map([...known, ...(step.name ? [step] : [])].map(({ source, name }) => [toValue({ source, name }), { source, name }]));
  return (
    <label>
      Event
      <select value={step.name && toValue(step)} required onChange={(e) => onChange({ type: "event", ...options.get(e.target.value)! })}>
        <option value="" disabled>{options.size > 0 ? "Choose one" : "No events on these dates"}</option>
        {[...options].map(([value, { source, name }]) => <option key={value} value={value}>{name}{source === "click" && " (click event)"}</option>)}
      </select>
    </label>
  );
}
