import { type FormEvent, useCallback, useState } from "react";
import type { Heatmap, HeatmapPage } from "../../lib/heatmap-types";
import { drawBoxes, findAll } from "../heatmaps/draw";
import { Overlay, useBackground } from "../heatmaps/overlay";
import { formatCount } from "../ui/format";
import { ApiError, send, useApi } from "../ui/use-api";

type Props = { siteId: string; range: URLSearchParams; onDone(): void };

/** Whether the browser understands a selector. The tracker asks the same of the visitor's. */
const isSelector = (text: string) => findAll(document, text) !== null;

export function ClickEventForm({ siteId, range, onDone }: Props) {
  const [name, setName] = useState("");
  const [selector, setSelector] = useState("");
  const [problem, setProblem] = useState<string>();
  const [isSaving, setIsSaving] = useState(false);
  const isBad = selector.trim() !== "" && !isSelector(selector);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (isBad || isSaving) return;
    setIsSaving(true);
    setProblem(undefined);
    try {
      await send("POST", `/api/click-events?${new URLSearchParams({ site: siteId })}`, { name: name.trim(), selector: selector.trim() });
      onDone();
    } catch (e) {
      setProblem(e instanceof ApiError ? e.message : "The click event could not be saved. Try again.");
      setIsSaving(false);
    }
  }

  return (
    <section aria-labelledby="new-event">
      <h2 id="new-event">Create a click event</h2>
      <form className="form" onSubmit={save}>
        <label className="field"><span>Name</span><input value={name} onChange={(e) => setName(e.target.value)} required maxLength={64} autoFocus /></label>
        <label className="field">
          <span>CSS selector</span>
          <input
            value={selector} onChange={(e) => setSelector(e.target.value)} required maxLength={1000} spellCheck={false} autoCapitalize="off"
            aria-invalid={isBad} aria-describedby="selector-help"
          />
          <small id="selector-help">For example <code>#buy</code> or <code>a[href^=&quot;/pricing&quot;]</code>. A click on anything inside the element counts too.</small>
        </label>
        {isBad && <p role="alert">This is not a valid CSS selector.</p>}
        {problem && <p role="alert">{problem}</p>}
        <p className="actions">
          <button type="submit" className="primary" disabled={isBad || isSaving}>Create</button>
          <button type="button" onClick={onDone}>Cancel</button>
        </p>
      </form>
      <Preview range={range} selector={isBad ? "" : selector.trim()} />
    </section>
  );
}

/** What the selector matches on the newest snapshot of a page. */
function Preview({ range, selector }: { range: URLSearchParams; selector: string }) {
  const { data, error } = useApi<{ pages: HeatmapPage[] }>(`/api/heatmap/pages?${range}`);
  const [chosen, setChosen] = useState<string>();
  if (error) return <p role="alert">{error}</p>;
  if (!data) return <p>Loading…</p>;
  const pages = data.pages.map(({ path, device }) => ({ id: `${device} ${path}`, path, device }));
  const page = pages.find(({ id }) => id === chosen) ?? pages[0];
  if (!page) return <p className="hint">There is no page to preview it on, because nobody was recorded on these dates.</p>;
  return (
    <>
      <div className="toolbar">
        <label>
          Preview on
          <select value={page.id} onChange={(e) => setChosen(e.target.value)}>
            {pages.map(({ id, path, device }) => <option key={id} value={id}>{path} ({device})</option>)}
          </select>
        </label>
      </div>
      <PagePreview key={page.id} address={`/api/heatmap?${new URLSearchParams({ ...Object.fromEntries(range), path: page.path, device: page.device, view: "scroll" })}`} selector={selector} />
    </>
  );
}

function PagePreview({ address, selector }: { address: string; selector: string }) {
  const { data, error } = useApi<Heatmap>(address);
  const { root, background, problem, round } = useBackground(data?.snapshot ?? null);
  const matches = background && selector ? findAll(background.document, selector) : null;
  const draw = useCallback((canvas: HTMLCanvasElement, width: number, height: number, scale: number, top: number) => {
    drawBoxes(canvas, width, height, (selector && findAll(background!.document, selector)) || [], { scale, top });
  }, [background, selector]);
  return (
    <>
      {(error ?? problem) && <p role="alert">{error ?? `The snapshot of this page could not be shown: ${problem}`}</p>}
      {data?.snapshot === null && <p className="warning">There is no snapshot of this page from the last 30 days.</p>}
      {matches && <p role="status">{matches.length === 0 ? "Nothing on this page matches." : `Matches ${formatCount(matches.length, "element")} on this page.`}</p>}
      <div ref={root} className="heat-page" hidden={!background} />
      {background && <Overlay label="Preview" round={round} root={root} background={background} draw={draw} selected={selector || undefined} />}
    </>
  );
}
