"use client";

import "@rrweb/replay/dist/style.css";
import { type KeyboardEvent, useEffect, useReducer, useRef, useState } from "react";
import type { SessionDetails } from "../../lib/session-types";
import { filtersIn } from "../recordings/filters";
import { formatCountry, formatDuration, formatTime } from "../ui/format";
import { Frame, type View } from "../ui/frame";
import { getJson, send, useApi } from "../ui/use-api";
import { loadParts } from "./load";
import { Playback } from "./playback";
import { type Gap, type Mark, marksOf } from "./timeline";

const SPEEDS = ["1", "2", "4", "8"];
/** How far the arrow keys move. */
const STEP_MS = 5000;
const KINDS = { page: "Page", event: "Event", rage: "Rage click", dead: "Dead click", quick: "Quick back" };

export const ReplayPage = () => (
  <Frame title="Replay" hasRange={false}>
    {(view) => {
      const sessionId = view.query.get("session") ?? "";
      return <Replay key={sessionId} sessionId={sessionId} {...view} />;
    }}
  </Frame>
);

type Props = View & { sessionId: string };

function Replay(props: Props) {
  const { sessionId, site, link } = props;
  const [details, setDetails] = useState<SessionDetails>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    const abort = new AbortController();
    getJson<SessionDetails>(`/api/sessions/${sessionId}`, abort.signal).then(setDetails, (e: Error) => {
      if (!abort.signal.aborted) setError(e.message);
    });
    return () => abort.abort();
  }, [sessionId]);
  const session = details?.session;
  return (
    <>
      <Actions {...props} visitorId={session?.visitorId ?? null} />
      {error && <p role="alert">{error}</p>}
      {!error && !details && <p>Loading…</p>}
      {session && (
        <p className="hint">
          {[
            formatTime(session.startedAt, site.timezone), formatCountry(session.country), session.device, session.browser, session.os,
            session.referrer && `from ${session.referrer}`, `${formatDuration(session.activeMs)} active`,
          ].filter(Boolean).join(" · ")}
        </p>
      )}
      {details && <Player details={details} {...props} />}
      {!details && <p><a href={link("/recordings", filtersIn(props.query))}>Back to all recordings</a></p>}
    </>
  );
}

function Actions({ sessionId, site, from, to, query, link, visitorId }: Props & { visitorId: string | null }) {
  const filters = filtersIn(query);
  const { data } = useApi<{ newer: string | null; older: string | null }>(
    `/api/sessions/${sessionId}/neighbors?${new URLSearchParams({ site: site.id, from, to, ...filters })}`,
  );
  const [error, setError] = useState<string>();
  const [isBusy, setBusy] = useState(false);
  const settings = { ...filters, speed: query.get("speed"), skip: query.get("skip") };
  const list = link("/recordings", filters);

  async function remove(question: string, run: () => Promise<unknown>, next: string) {
    if (!confirm(question)) return;
    setBusy(true);
    try {
      await run();
      location.assign(next);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }
  const removeSession = () => {
    const next = data?.older ?? data?.newer;
    return remove("Delete this visit and its recording? This cannot be undone.",
      () => send("DELETE", `/api/sessions/${sessionId}`), next ? link("/replay", { ...settings, session: next }) : list);
  };
  const removeVisitor = () => remove("Delete every visit of this visitor? This cannot be undone.", async () => {
    for (let left = 1; left > 0;) ({ left } = await send<{ left: number }>("DELETE", `/api/visitors/${visitorId}`));
  }, list);

  return (
    <>
      <nav className="actions" aria-label="Visits">
        <a href={list}>All recordings</a>
        {(["newer", "older"] as const).map((side) => {
          const label = side === "newer" ? "Previous visit" : "Next visit";
          const id = data?.[side];
          return id ? <a key={side} href={link("/replay", { ...settings, session: id })}>{label}</a> : <span key={side} className="hint">{label}</span>;
        })}
        <button type="button" onClick={removeSession} disabled={isBusy || !data}>Delete visit</button>
        {visitorId && <button type="button" onClick={removeVisitor} disabled={isBusy}>Delete visitor</button>}
      </nav>
      {error && <p role="alert">{error}</p>}
    </>
  );
}

function Player({ details, query, setQuery }: Props & { details: SessionDetails }) {
  const stage = useRef<HTMLDivElement>(null);
  const [playback, setPlayback] = useState<Playback>();
  const [gaps, setGaps] = useState<Gap[]>([]);
  const [error, setError] = useState<string>();
  const [, refresh] = useReducer((count: number) => count + 1, 0);
  const speed = SPEEDS.includes(query.get("speed") ?? "") ? query.get("speed")! : "1";
  const skips = query.get("skip") !== "0";

  useEffect(() => {
    const abort = new AbortController();
    const root = stage.current!;
    const listeners: (() => void)[] = [];
    let opened: Playback | undefined;

    async function open() {
      // Loaded here because it needs a browser, and pages are prerendered without one.
      const library = import("@rrweb/replay");
      library.catch(() => {});
      for await (const part of loadParts(details, abort.signal)) {
        if (part.gaps.length > 0) setGaps((gaps) => [...gaps, ...part.gaps]);
        if (opened) opened.add(part.events);
        else if (part.events.length > 1) {
          const { Replayer } = await library;
          abort.signal.throwIfAborted();
          opened = new Playback(Replayer, root, part.events, details.session.lastSeenAt, refresh);
          listeners.push(fit(root, opened));
          setPlayback(opened);
          opened.play();
        }
      }
      if (!opened) throw new Error("This visit has no recording to play");
      opened.complete();
    }

    open().catch((e: Error) => {
      if (!abort.signal.aborted) setError(e.message);
    });
    return () => {
      abort.abort();
      for (const stop of listeners) stop();
      opened?.destroy();
      setPlayback(undefined);
      setGaps([]);
    };
  }, [details]);

  useEffect(() => playback?.setSpeed(Number(speed)), [playback, speed]);
  useEffect(() => playback?.setSkipping(skips), [playback, skips]);
  useEffect(() => {
    const timer = setInterval(refresh, 100);
    return () => clearInterval(timer);
  }, []);

  const marks = marksOf(details);
  const start = playback?.start ?? details.session.startedAt;
  const time = playback?.time ?? 0;
  const seek = (at: number) => playback?.seek(at);
  const goTo = ({ kind, at }: Mark) => (kind === "page" || kind === "quick" ? playback?.seekToPage(at - start) : seek(at - start));
  const gap = gaps.find(({ from, to }) => time >= from - start && time < to - start);
  const status = playback?.status;

  return (
    <div className="replay">
      <div>
        {error && <p role="alert">{error}</p>}
        {!error && !playback && <p>Loading the recording…</p>}
        <div ref={stage} className="stage" />
        {playback && (
          <>
            <Timeline time={time} end={playback.end} start={start} marks={marks} gaps={gaps} seek={seek} goTo={goTo} />
            <div className="playbar">
              <button type="button" className="primary" onClick={() => (status === "playing" ? playback.pause() : playback.play())}>
                {status === "playing" ? "Pause" : status === "finished" ? "Play again" : "Play"}
              </button>
              <output aria-label="Time" aria-live="off">{formatDuration(time)} / {formatDuration(playback.end)}</output>
              <label>
                Speed
                <select value={speed} onChange={(e) => setQuery({ speed: e.target.value === "1" ? null : e.target.value })}>
                  {SPEEDS.map((value) => <option key={value} value={value}>{value}x</option>)}
                </select>
              </label>
              <label><input type="checkbox" checked={skips} onChange={(e) => setQuery({ skip: e.target.checked ? null : "0" })} />Skip inactivity</label>
              <span className="hint">
                {status === "waiting" ? "Loading…" : gap ? "Gap in the recording" : playback.isSkipping && status === "playing" ? "Skipping inactivity" : ""}
              </span>
            </div>
          </>
        )}
        {gaps.length > 0 && <p className="warning">Part of this recording is missing. The timeline shows where.</p>}
      </div>
      <Panel marks={marks} start={start} time={time} goTo={goTo} isReady={playback !== undefined} />
    </div>
  );
}

/** Scale the recorded window to the space there is, without enlarging it. Returns how to stop. */
function fit(root: HTMLElement, { replayer }: Playback) {
  let size = { width: 0, height: 0 };
  const scale = () => {
    if (size.width === 0) return;
    // Leaves room for the controls below.
    const factor = Math.min(1, root.clientWidth / size.width, Math.max(300, innerHeight - 230) / size.height);
    replayer.wrapper.style.transform = `scale(${factor})`;
    replayer.wrapper.style.width = `${size.width}px`;
    root.style.height = `${size.height * factor}px`;
  };
  replayer.on("resize", (next) => {
    size = next as typeof size;
    scale();
  });
  window.addEventListener("resize", scale);
  return () => window.removeEventListener("resize", scale);
}

type TimelineProps = { time: number; end: number; start: number; marks: Mark[]; gaps: Gap[]; seek(at: number): void; goTo(mark: Mark): void };

function Timeline({ time, end, start, marks, gaps, seek, goTo }: TimelineProps) {
  const percent = (at: number) => `${Math.max(0, Math.min(1, (at - start) / Math.max(1, end))) * 100}%`;
  function onKeyDown(event: KeyboardEvent) {
    const step = { ArrowLeft: -STEP_MS, ArrowDown: -STEP_MS, ArrowRight: STEP_MS, ArrowUp: STEP_MS }[event.key];
    if (step === undefined) return;
    event.preventDefault();
    seek(time + step);
  }
  return (
    <div className="timeline">
      {/* The list beside the player has the same marks, for keyboards and screen readers. */}
      <div className="track" aria-hidden="true">
        {gaps.map((gap) => (
          <span key={gap.from} className="gap" title="Gap in the recording" style={{ left: percent(gap.from), right: `calc(100% - ${percent(gap.to)})` }} />
        ))}
        {marks.map((mark, i) => (
          <button
            key={i} type="button" tabIndex={-1} className={`mark ${mark.kind}`} title={`${KINDS[mark.kind]}: ${mark.label}`}
            style={{ left: percent(mark.at) }} onClick={() => goTo(mark)}
          />
        ))}
      </div>
      <input
        type="range" aria-label="Position" aria-valuetext={`${formatDuration(time)} of ${formatDuration(end)}`}
        min={0} max={Math.max(1, Math.round(end))} value={Math.round(time)} onChange={(e) => seek(Number(e.target.value))} onKeyDown={onKeyDown}
      />
    </div>
  );
}

type PanelProps = { marks: Mark[]; start: number; time: number; isReady: boolean; goTo(mark: Mark): void };

function Panel({ marks, start, time, isReady, goTo }: PanelProps) {
  const current = marks.findLastIndex((mark) => mark.at - start <= time);
  return (
    <section className="panel" aria-labelledby="happened">
      <h2 id="happened">Pages and events</h2>
      <ol>
        {marks.map((mark, i) => (
          <li key={i}>
            <button type="button" disabled={!isReady} aria-current={i === current ? "step" : undefined} onClick={() => goTo(mark)}>
              <span>{formatDuration(Math.max(0, mark.at - start))}</span>
              <span className={`kind ${mark.kind}`}>{KINDS[mark.kind]}</span>
              <span>{mark.label}</span>
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}
