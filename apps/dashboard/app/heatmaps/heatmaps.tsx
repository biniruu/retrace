"use client";

import "@rrweb/replay/dist/style.css";
import { shareReaching } from "@retrace/shared";
import { type MouseEvent, useCallback, useEffect, useRef, useState } from "react";
import type { ClickGroup, Heatmap, HeatmapPage } from "../../lib/heatmap-types";
import { formatCount } from "../ui/format";
import { Frame, type View } from "../ui/frame";
import { useApi } from "../ui/use-api";
import { type Background, openBackground } from "./background";
import { drawDepths, drawSpots, LEGEND, placeClicks, placeMoves } from "./draw";

/** Below this many page views, a few visitors decide what the map looks like. */
const SMALL_SAMPLE = 30;
const VIEWS = [["clicks", "Clicks"], ["moves", "Movement"], ["scroll", "Scroll"]] as const;
const DEVICES = [["desktop", "Desktop"], ["tablet", "Tablet"], ["mobile", "Mobile"]] as const;
const ONLY = [["clicks", "All clicks"], ["rage", "Rage clicks"], ["dead", "Dead clicks"]] as const;
type Only = (typeof ONLY)[number][0];

export const HeatmapsPage = () => <Frame title="Heatmaps">{(view) => <Heatmaps {...view} />}</Frame>;

const percent = (share: number) => `${(share * 100).toFixed(share > 0 && share < 0.1 ? 1 : 0)}%`;

function Heatmaps({ site, from, to, query, setQuery }: View) {
  const range = new URLSearchParams({ site: site.id, from, to });
  const { data, error } = useApi<{ pages: HeatmapPage[] }>(`/api/heatmap/pages?${range}`);
  if (error) return <p role="alert">{error}</p>;
  if (!data) return <p>Loading…</p>;
  if (data.pages.length === 0) return <p>No page was viewed on these dates by a visitor who agreed to be recorded.</p>;

  const paths = [...new Set(data.pages.map((page) => page.path))];
  const path = query.get("path") ?? paths[0];
  const viewsOn = (device: string) => data.pages.find((page) => page.path === path && page.device === device)?.views ?? 0;
  const device = DEVICES.find(([name]) => name === query.get("device"))?.[0]
    ?? data.pages.find((page) => page.path === path)?.device ?? "desktop";
  const view = VIEWS.find(([name]) => name === query.get("view"))?.[0] ?? "clicks";
  const only = ONLY.find(([name]) => name === query.get("only"))?.[0] ?? "clicks";
  if (!paths.includes(path)) paths.unshift(path);
  const params = new URLSearchParams({ ...Object.fromEntries(range), path, device, view });
  return (
    <>
      <div className="toolbar">
        <label>
          Page
          <select value={path} onChange={(e) => setQuery({ path: e.target.value, device: null })}>
            {paths.map((name) => <option key={name}>{name}</option>)}
          </select>
        </label>
        <label>
          Device
          <select value={device} onChange={(e) => setQuery({ path, device: e.target.value })}>
            {DEVICES.map(([name, label]) => <option key={name} value={name}>{label} ({viewsOn(name)})</option>)}
          </select>
        </label>
        <label>
          View
          <select value={view} onChange={(e) => setQuery({ view: e.target.value })}>
            {VIEWS.map(([name, label]) => <option key={name} value={name}>{label}</option>)}
          </select>
        </label>
        {view === "clicks" && (
          <label>
            Show
            <select value={only} onChange={(e) => setQuery({ only: e.target.value === "clicks" ? null : e.target.value })}>
              {ONLY.map(([name, label]) => <option key={name} value={name}>{label}</option>)}
            </select>
          </label>
        )}
      </div>
      <OneHeatmap key={`${site.id} ${path} ${device}`} address={`/api/heatmap?${params}`} only={only} />
    </>
  );
}

function OneHeatmap({ address, only }: { address: string; only: Only }) {
  const { data, error } = useApi<Heatmap>(address);
  // Kept while the next answer loads, so that the page behind it stays. The key takes care of another page.
  const [snapshot, setSnapshot] = useState<{ value: Heatmap["snapshot"] }>();
  useEffect(() => {
    if (data) setSnapshot((old) => (old?.value?.pageviewId === data.snapshot?.pageviewId && old ? old : { value: data.snapshot }));
  }, [data]);
  const { root, background, problem, round } = useBackground(snapshot?.value ?? null);
  const [selected, setSelected] = useState<string>();
  const [byPosition, setByPosition] = useState(0);

  const weigh = useCallback((group: ClickGroup) => group[only], [only]);
  const draw = useCallback((canvas: HTMLCanvasElement, width: number, height: number, scale: number, top: number) => {
    if (!data || !background) return;
    const place = { scale, top };
    if (data.clicks) {
      const { spots, byPosition } = placeClicks(background.document, { width: background.pageWidth }, data.clicks.groups, weigh);
      setByPosition(byPosition);
      drawSpots(canvas, width, height, spots, place, 24);
    } else if (data.moves) drawSpots(canvas, width, height, placeMoves(data.moves, background.pageWidth), place, 18);
    else if (data.depths) drawDepths(canvas, width, height, data.depths, data.firstScreenPct, background.pageHeight, place);
  }, [data, background, weigh]);

  const total = data?.clicks ? data.clicks.groups.reduce((sum, group) => sum + weigh(group), 0) : 0;
  return (
    <>
      {error && <p role="alert">{error}</p>}
      {data && (
        <p className="hint">
          {formatCount(data.views, "page view")}
          {data.clicks && `, ${formatCount(total, only === "clicks" ? "click" : `${only} click`)}`}
          {data.moves && `, ${data.moves.views.toLocaleString()} with mouse movement`}
        </p>
      )}
      {data && data.views < SMALL_SAMPLE && (
        <p className="warning">Fewer than {SMALL_SAMPLE} page views. A few visitors can decide what this map looks like.</p>
      )}
      {data?.clicks && data.clicks.groups.reduce((sum, group) => sum + group.clicks, 0) < data.clicks.total && (
        <p className="hint">Only the most clicked places are shown.</p>
      )}
      {data?.clicks && background && byPosition > 0 && (
        <p className="hint">{byPosition.toLocaleString()} of these are placed by their position on the page, because this snapshot does not have their element.</p>
      )}
      {snapshot?.value === null && (
        <p className="warning">There is no snapshot of this page on this device from the last 30 days, so there is nothing to draw on.</p>
      )}
      {problem && <p role="alert">The snapshot of this page could not be shown: {problem}</p>}
      <div className="heat">
        <div>
          <div ref={root} className="heat-page" hidden={!background} />
          {background && (
            <Overlay
              round={round} root={root} background={background} draw={draw}
              selected={data?.clicks && selected} groups={data?.clicks?.groups} onSelect={setSelected}
            />
          )}
          {background && data && (
            <p className="legend hint">Fewer <span style={{ background: LEGEND }} /> More</p>
          )}
        </div>
        {data?.clicks && <Elements groups={data.clicks.groups} weigh={weigh} total={total} selected={selected} onSelect={setSelected} />}
        {data?.depths && <Depths data={data} />}
      </div>
    </>
  );
}

/** Open the snapshot in `root`. `round` changes whenever its layout does. */
function useBackground(snapshot: Heatmap["snapshot"]) {
  const root = useRef<HTMLDivElement>(null);
  const [background, setBackground] = useState<Background>();
  const [problem, setProblem] = useState<string>();
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (!snapshot) return;
    const abort = new AbortController();
    let opened: Background | undefined;
    openBackground(root.current!, snapshot, abort.signal).then((next) => {
      opened = next;
      next.onLayout(() => setRound((count) => count + 1));
      setBackground(next);
    }, (e: Error) => {
      if (!abort.signal.aborted) setProblem(e.message);
    });
    return () => {
      abort.abort();
      opened?.destroy();
      setBackground(undefined);
      setProblem(undefined);
    };
  }, [snapshot]);
  return { root, background, problem, round };
}

type OverlayProps = {
  root: React.RefObject<HTMLDivElement | null>;
  background: Background;
  /** Changes when the layout of the page does. */
  round: number;
  draw(canvas: HTMLCanvasElement, width: number, height: number, scale: number, top: number): void;
  groups?: ClickGroup[];
  selected?: string;
  onSelect(selector: string | undefined): void;
};

/**
 * Lies over the page and scrolls it. The frame keeps the size of the visitor's
 * window, because pages are laid out by it, and scrolls inside.
 */
function Overlay({ root, background, round, draw, groups, selected, onSelect }: OverlayProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ scale: 0, pageHeight: 0 });
  const [box, setBox] = useState<DOMRect>();

  useEffect(() => {
    const measure = () => {
      const { width, height, pageHeight } = background;
      const scale = Math.min(1, root.current!.clientWidth / width, Math.max(300, innerHeight - 120) / height);
      background.scale(scale);
      root.current!.style.height = `${height * scale}px`;
      setSize({ scale, pageHeight });
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [root, background, round]);

  const show = useCallback(() => {
    if (size.scale === 0) return;
    background.scrollTo(scroller.current!.scrollTop / size.scale);
    const top = background.document.defaultView!.scrollY;
    draw(canvas.current!, background.width * size.scale, background.height * size.scale, size.scale, top);
    let found: Element | null = null;
    if (selected) {
      try {
        found = background.document.querySelector(selected);
      } catch {
        // Not a selector that this browser knows.
      }
    }
    setBox(found?.getBoundingClientRect());
  }, [background, draw, size, selected]);
  useEffect(show, [show]);

  // Choosing an element in the list brings it into view.
  useEffect(() => {
    if (!selected || size.scale === 0) return;
    try {
      const rect = background.document.querySelector(selected)?.getBoundingClientRect();
      if (rect && (rect.top < 0 || rect.bottom > background.height)) {
        scroller.current!.scrollTop = (rect.top + background.document.defaultView!.scrollY - background.height / 3) * size.scale;
      }
    } catch {
      // Not a selector that this browser knows.
    }
  }, [background, selected, size]);

  /** Select the nearest element under the pointer that was clicked. */
  function choose(event: MouseEvent) {
    if (!groups) return;
    const { left, top } = canvas.current!.getBoundingClientRect();
    let element = background.document.elementFromPoint((event.clientX - left) / size.scale, (event.clientY - top) / size.scale);
    const clicked = [...new Set(groups.map((group) => group.selector))];
    for (; element; element = element.parentElement) {
      const matching = clicked.find((selector) => {
        try {
          return element!.matches(selector);
        } catch {
          return false;
        }
      });
      if (matching) return onSelect(matching);
    }
    onSelect(undefined);
  }

  const { scale, pageHeight } = size;
  return (
    <div
      ref={scroller} className="heat-overlay" tabIndex={0} role="region" aria-label="Heatmap" onScroll={show}
      style={{ width: background.width * scale, height: background.height * scale, marginTop: -background.height * scale }}
    >
      <div style={{ height: Math.max(pageHeight, background.height) * scale }}>
        <div className="heat-window" style={{ height: background.height * scale }} onClick={choose}>
          <canvas ref={canvas} />
          {box && <span className="heat-selected" style={{ left: box.left * scale, top: box.top * scale, width: box.width * scale, height: box.height * scale }} />}
        </div>
      </div>
    </div>
  );
}

type ElementsProps = { groups: ClickGroup[]; weigh(group: ClickGroup): number; total: number; selected?: string; onSelect(selector: string | undefined): void };
const LISTED = 50;

/** The clicked elements, most clicked first. */
function Elements({ groups, weigh, total, selected, onSelect }: ElementsProps) {
  const counts = new Map<string, number>();
  for (const group of groups) counts.set(group.selector, (counts.get(group.selector) ?? 0) + weigh(group));
  const listed = [...counts].filter(([, count]) => count > 0).sort((a, b) => b[1] - a[1]);
  return (
    <section className="panel" aria-labelledby="elements">
      <h2 id="elements">Clicked elements</h2>
      {selected && counts.has(selected) && (
        <p role="status"><strong>{formatCount(counts.get(selected)!, "click")}, {percent(total ? counts.get(selected)! / total : 0)}</strong><br />on <code>{selected}</code></p>
      )}
      {listed.length === 0 && <p>None on these dates.</p>}
      {listed.length > 0 && (
        <ol>
          {listed.slice(0, LISTED).map(([selector, count]) => (
            <li key={selector}>
              <button type="button" aria-pressed={selector === selected} onClick={() => onSelect(selector === selected ? undefined : selector)}>
                <span>{count.toLocaleString()}</span>
                <span className="kind">{percent(count / total)}</span>
                <span>{selector}</span>
              </button>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function Depths({ data }: { data: Heatmap }) {
  return (
    <section className="panel" aria-labelledby="depths">
      <h2 id="depths">How far they got</h2>
      <table>
        <thead><tr><th scope="col">Depth of the page</th><th scope="col">Page views</th></tr></thead>
        <tbody>
          {Array.from({ length: 10 }, (_, i) => (i + 1) * 10).map((pct) => (
            <tr key={pct}><td>{pct}%</td><td>{percent(shareReaching(data.depths!, pct))}</td></tr>
          ))}
        </tbody>
      </table>
      {data.firstScreenPct !== null && <p>On average, {Math.round(data.firstScreenPct)}% of the page is seen without scrolling.</p>}
    </section>
  );
}
