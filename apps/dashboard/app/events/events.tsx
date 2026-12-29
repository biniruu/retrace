"use client";

import { useState } from "react";
import type { ClickEvent, EventCount } from "../../lib/event-types";
import { formatTime } from "../ui/format";
import { Frame, type View } from "../ui/frame";
import { Scroll } from "../ui/scroll";
import { send, useApi } from "../ui/use-api";
import { ClickEventForm } from "./form";

export const EventsPage = () => <Frame title="Events">{(view) => <Events key={view.site.id} {...view} />}</Frame>;

function Events({ site, from, to }: View) {
  const range = new URLSearchParams({ site: site.id, from, to });
  const { data, error } = useApi<{ events: EventCount[] }>(`/api/events?${range}`);
  const rules = useApi<{ clickEvents: ClickEvent[] }>(`/api/click-events?${new URLSearchParams({ site: site.id })}`);
  const [isAdding, setIsAdding] = useState(false);
  const [problem, setProblem] = useState<string>();

  async function remove({ id, name }: ClickEvent) {
    if (!confirm(`Stop recording "${name}"? What it has recorded so far stays.`)) return;
    setProblem(undefined);
    await send("DELETE", `/api/click-events/${id}`).catch((e: Error) => setProblem(e.message));
    rules.reload();
  }

  return (
    <>
      {error && <p role="alert">{error}</p>}
      {!data && !error && <p>Loading…</p>}
      {data?.events.length === 0 && <p>No events on these dates.</p>}
      {data && data.events.length > 0 && (
        <Scroll label="List of events">
          <table aria-label="Events">
            <thead><tr><th scope="col">Name</th><th scope="col">Sent by</th><th scope="col" className="number">Times</th><th scope="col" className="number">Visits</th></tr></thead>
            <tbody>
              {data.events.map(({ name, source, events, sessions }) => (
                <tr key={`${source} ${name}`}>
                  <td>{name}</td><td>{source === "code" ? "The site's code" : "A click event"}</td>
                  <td className="number">{events.toLocaleString()}</td><td className="number">{sessions.toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Scroll>
      )}

      <h2 id="click-events">Click events</h2>
      <p className="hint">A click event is recorded when a visitor clicks an element that its selector matches. It has no data from before it was created.</p>
      {(rules.error ?? problem) && <p role="alert">{rules.error ?? problem}</p>}
      {rules.data && rules.data.clickEvents.length > 0 && (
        <Scroll label="List of click events">
          <table aria-labelledby="click-events">
            <thead><tr><th scope="col">Name</th><th scope="col">Selector</th><th scope="col">Created</th><th scope="col"><span className="unseen">Delete</span></th></tr></thead>
            <tbody>
              {rules.data.clickEvents.map((rule) => (
                <tr key={rule.id}>
                  <td>{rule.name}</td><td><code>{rule.selector}</code></td><td>{formatTime(rule.createdAt, site.timezone)}</td>
                  <td className="number"><button type="button" aria-label={`Delete ${rule.name}`} onClick={() => remove(rule)}>Delete</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Scroll>
      )}
      {isAdding
        ? <ClickEventForm siteId={site.id} range={range} onDone={() => { setIsAdding(false); rules.reload(); }} />
        : <p><button type="button" onClick={() => setIsAdding(true)}>Create a click event</button></p>}
    </>
  );
}
