import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from "react";
import type { Day } from "../../lib/stats-types";
import { formatDay } from "../ui/format";

const SERIES = [["views", "Page views"], ["visits", "Visits"]] as const;
const HEIGHT = 240;
const EDGE = { top: 12, right: 12, bottom: 28, left: 48 };

/** A round number at or above the highest value, that divides into four whole steps. */
function topOf(most: number): number {
  const steps = [1, 2, 3, 5, 10];
  const size = 10 ** Math.max(0, Math.floor(Math.log10(Math.max(most / 4, 1))));
  return 4 * size * steps.find((step) => 4 * size * step >= most)!;
}

/** Visits and page views of each day, as two lines, and as a table for who prefers one. */
export function DailyChart({ days }: { days: Day[] }) {
  const root = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(800);
  const [at, setAt] = useState<number>();
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.max(280, entry.contentRect.width)));
    observer.observe(root.current!);
    return () => observer.disconnect();
  }, []);

  const top = topOf(Math.max(...days.map((day) => Math.max(day.views, day.visits))));
  const [inner, tall] = [width - EDGE.left - EDGE.right, HEIGHT - EDGE.top - EDGE.bottom];
  const x = (i: number) => EDGE.left + (days.length === 1 ? inner / 2 : (i / (days.length - 1)) * inner);
  const y = (value: number) => EDGE.top + tall - (value / top) * tall;
  const every = Math.ceil(days.length / Math.max(2, Math.floor(inner / 90)));
  const shown = at !== undefined && at < days.length ? at : undefined;

  const near = (event: PointerEvent<SVGSVGElement>) => {
    const place = (event.clientX - event.currentTarget.getBoundingClientRect().left - EDGE.left) / inner;
    setAt(Math.min(days.length - 1, Math.max(0, Math.round(place * (days.length - 1)))));
  };
  const step = (event: KeyboardEvent) => {
    const to = { ArrowLeft: (shown ?? days.length) - 1, ArrowRight: (shown ?? -1) + 1, Home: 0, End: days.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    setAt(Math.min(days.length - 1, Math.max(0, to)));
  };

  return (
    <section>
      <h2 id="daily">Visits by day</h2>
      <p className="keys">{SERIES.map(([name, label]) => <span key={name}><i className={name} />{label}</span>)}</p>
      <div ref={root} className="chart">
        <svg
          width={width} height={HEIGHT} role="img" aria-labelledby="daily" aria-describedby="daily-day" tabIndex={0}
          onPointerMove={near} onPointerLeave={() => setAt(undefined)} onKeyDown={step} onBlur={() => setAt(undefined)}
        >
          {[0, 1, 2, 3, 4].map((line) => (
            <g key={line}>
              <line x1={EDGE.left} x2={width - EDGE.right} y1={y((line * top) / 4)} y2={y((line * top) / 4)} className={line === 0 ? "axis" : "grid"} />
              <text x={EDGE.left - 8} y={y((line * top) / 4)} textAnchor="end" dominantBaseline="middle">{((line * top) / 4).toLocaleString()}</text>
            </g>
          ))}
          {days.map(({ day }, i) => i % every === 0 && (
            <text key={day} x={x(i)} y={HEIGHT - 8} textAnchor={days.length === 1 ? "middle" : i === 0 ? "start" : i === days.length - 1 ? "end" : "middle"}>{formatDay(day, "short")}</text>
          ))}
          {shown !== undefined && <line x1={x(shown)} x2={x(shown)} y1={EDGE.top} y2={EDGE.top + tall} className="axis" />}
          {SERIES.map(([name]) => (
            <g key={name} className={name}>
              <polyline points={days.map((day, i) => `${x(i)},${y(day[name])}`).join(" ")} />
              {days.map((day, i) => (days.length === 1 || i === shown) && <circle key={day.day} cx={x(i)} cy={y(day[name])} r={5} />)}
            </g>
          ))}
        </svg>
        <p id="daily-day" role="status" className="tip" hidden={shown === undefined} style={shown === undefined ? undefined : x(shown) > width / 2 ? { right: width - x(shown) + 12 } : { left: x(shown) + 12 }}>
          {shown !== undefined && (
            <>
              <span>{formatDay(days[shown].day)}</span>
              {SERIES.map(([name, label]) => <span key={name}><i className={name} /><strong>{days[shown][name].toLocaleString()}</strong> {label}</span>)}
            </>
          )}
        </p>
      </div>
      <details>
        <summary>Show as a table</summary>
        <table aria-labelledby="daily">
          <thead><tr><th scope="col">Day</th><th scope="col" className="number">Page views</th><th scope="col" className="number">Visits</th></tr></thead>
          <tbody>
            {days.toReversed().map(({ day, views, visits }) => (
              <tr key={day}><td>{formatDay(day)}</td><td className="number">{views.toLocaleString()}</td><td className="number">{visits.toLocaleString()}</td></tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}
