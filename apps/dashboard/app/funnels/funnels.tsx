"use client";

import { addDays, dayIn, type FunnelStep } from "@retrace/shared";
import { useState } from "react";
import type { ClickEvent } from "../../lib/event-types";
import type { Funnel, FunnelCounts, FunnelGroup } from "../../lib/funnel-types";
import { formatDay, formatDevice, formatDuration, formatShare } from "../ui/format";
import { Frame, type View } from "../ui/frame";
import { Scroll } from "../ui/scroll";
import { send, useApi } from "../ui/use-api";
import { FunnelForm } from "./form";
import { now } from "../../lib/now";

export const FunnelsPage = () => <Frame title="Funnels">{(view) => <Funnels key={view.site.id} {...view} />}</Frame>;

/** What a step is called on the page. */
export const stepName = (step: FunnelStep) => (step.type === "page" ? step.path : step.name);

function Funnels(view: View) {
  const { site, query, setQuery } = view;
  const { data, error, reload } = useApi<{ funnels: Funnel[] }>(`/api/funnels?${new URLSearchParams({ site: site.id })}`);
  const [mode, setMode] = useState<"add" | "edit">();
  const [version, setVersion] = useState(0);
  if (error) return <p role="alert">{error}</p>;
  if (!data) return <p>Loading…</p>;

  const funnel = data.funnels.find(({ id }) => id === query.get("funnel")) ?? data.funnels[0];
  const onSaved = (id: string) => {
    setMode(undefined);
    setVersion((count) => count + 1);
    setQuery({ funnel: id });
    reload();
  };
  if (mode) {
    return <FunnelForm key={mode} view={view} funnel={mode === "edit" ? funnel : undefined} onSaved={onSaved} onCancel={() => setMode(undefined)} />;
  }
  return (
    <>
      {data.funnels.length === 0 && <p>A funnel shows how many visits get from one step to the next, such as from the front page to a sign-up.</p>}
      <div className="toolbar">
        {funnel && (
          <label>
            Funnel
            <select value={funnel.id} onChange={(e) => setQuery({ funnel: e.target.value })}>
              {data.funnels.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
        )}
        <p className="actions">
          {funnel && <button type="button" onClick={() => setMode("edit")}>Edit</button>}
          {funnel && <DeleteButton funnel={funnel} onDone={() => { setQuery({ funnel: null }); reload(); }} />}
          <button type="button" onClick={() => setMode("add")}>Create a funnel</button>
        </p>
      </div>
      {funnel && <Results key={`${funnel.id} ${version}`} id={funnel.id} {...view} />}
    </>
  );
}

function DeleteButton({ funnel, onDone }: { funnel: Funnel; onDone(): void }) {
  const [problem, setProblem] = useState<string>();
  async function remove() {
    if (!confirm(`Delete the funnel "${funnel.name}"? The visits it is about stay.`)) return;
    await send("DELETE", `/api/funnels/${funnel.id}`).then(onDone, (e: Error) => setProblem(e.message));
  }
  return <><button type="button" onClick={remove}>Delete</button>{problem && <span role="alert">{problem}</span>}</>;
}

function Results({ id, site, from, to, link }: View & { id: string }) {
  const { data, error } = useApi<{ funnel: Funnel; counts: FunnelCounts }>(`/api/funnels/${id}?${new URLSearchParams({ site: site.id, from, to })}`);
  const rules = useApi<{ clickEvents: ClickEvent[] }>(`/api/click-events?${new URLSearchParams({ site: site.id })}`);
  const [by, setBy] = useState<"device" | "referrer">("device");
  if (error) return <p role="alert">{error}</p>;
  if (!data) return <p>Loading…</p>;
  const { funnel: { steps }, counts } = data;
  const all = counts.all[0]?.steps ?? steps.map(() => ({ sessions: 0, medianMs: null }));
  const first = all[0].sessions;
  // A replay is kept for 30 days, so older visits can be counted but not watched.
  const hasOlder = from < addDays(dayIn(site.timezone, now()), -30);
  const clickNames = [...new Set(steps.flatMap((step) => (step.type === "event" && step.source === "click" ? [step.name] : [])))];

  return (
    <>
      {first === 0 && <p>No visit took the first step on these dates.</p>}
      {first > 0 && <p><strong>{formatShare(all.at(-1)!.sessions / first)}</strong> of the visits that took the first step also took the last one.</p>}
      <ol className="funnel">
        {steps.map((step, i) => {
          const { sessions, medianMs } = all[i];
          const next = all[i + 1];
          return (
            <li key={i}>
              <h2>{i + 1}. {stepName(step)} <small>{step.type === "page" ? "page" : step.source === "code" ? "event" : "click event"}</small></h2>
              <div className="track"><span style={{ width: `${first ? (sessions / first) * 100 : 0}%` }} /></div>
              <p>
                <strong>{sessions.toLocaleString()} {sessions === 1 ? "visit" : "visits"}</strong>
                {first > 0 && `, ${formatShare(sessions / first)} of the first step`}
                {i > 0 && medianMs !== null && `, typically ${formatDuration(medianMs)} after the step before`}
              </p>
              {next && sessions > 0 && (
                <p className="hint">
                  {(sessions - next.sessions).toLocaleString()} stopped here ({formatShare(1 - next.sessions / sessions)}).{" "}
                  {sessions > next.sessions && <a href={link("/recordings", { funnel: id, stopped: String(i + 1) })}>Watch drop-offs</a>}
                </p>
              )}
            </li>
          );
        })}
      </ol>
      {hasOlder && <p className="hint">Recordings are kept for 30 days, so only the newer drop-offs can be watched.</p>}
      {clickNames.map((name) => {
        const rule = rules.data?.clickEvents.find((other) => other.name === name);
        return (
          <p key={name} className="warning">
            “{name}” is a click event. It has no data from before it was created{rule ? `, on ${formatDay(dayIn(site.timezone, rule.createdAt))}` : ""}.
            {rules.data && !rule && " It has been deleted, so it is no longer recorded."}
          </p>
        );
      })}
      {first > 0 && (
        <>
          <h2 id="groups">By {by}</h2>
          <div className="toolbar">
            <label>Compare by<select value={by} onChange={(e) => setBy(e.target.value as typeof by)}><option value="device">Device</option><option value="referrer">Referrer</option></select></label>
          </div>
          <Groups groups={counts[by]} steps={steps} title={by === "device" ? "Device" : "Referrer"} format={by === "device" ? formatDevice : (name) => name ?? "No referrer"} />
        </>
      )}
    </>
  );
}

function Groups({ groups, steps, title, format }: { groups: FunnelGroup[]; steps: FunnelStep[]; title: string; format(name: string | null): string }) {
  return (
    <Scroll label="Funnel by group">
      <table aria-labelledby="groups">
        <thead><tr><th scope="col">{title}</th>{steps.map((step, i) => <th key={i} scope="col">{i + 1}. {stepName(step)}</th>)}</tr></thead>
        <tbody>
          {groups.map((group) => (
            <tr key={group.name}>
              <th scope="row">{format(group.name)}</th>
              {group.steps.map(({ sessions, medianMs }, i) => (
                <td key={i}>
                  {sessions.toLocaleString()}
                  {i > 0 && <> <small>({formatShare(sessions / group.steps[0].sessions)}{medianMs !== null && `, ${formatDuration(medianMs)}`})</small></>}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </Scroll>
  );
}
