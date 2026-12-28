"use client";

import "@rrweb/replay/dist/style.css";
import type { Replayer } from "@rrweb/replay";
import { useEffect, useRef, useState } from "react";
import { Frame, type View } from "../ui/frame";
import { loadEvents } from "./load";

type State = "loading" | "playing" | "paused" | "finished";

/** Fit the recorded window into the space there is, without enlarging it. */
function fit(stage: HTMLElement, replayer: Replayer, { width, height }: { width: number; height: number }) {
  const scale = Math.min(1, stage.clientWidth / width);
  replayer.wrapper.style.transform = `scale(${scale})`;
  stage.style.height = `${height * scale}px`;
}

export const ReplayPage = () => (
  <Frame title="Replay" hasRange={false}>
    {(view) => <Player key={view.query.get("session")} {...view} />}
  </Frame>
);

function Player({ query, link }: View) {
  const sessionId = query.get("session") ?? "";
  const stage = useRef<HTMLDivElement>(null);
  const player = useRef<Replayer>(null);
  const [state, setState] = useState<State>("loading");
  const [error, setError] = useState<string>();
  const [missing, setMissing] = useState(0);

  useEffect(() => {
    const abort = new AbortController();
    const root = stage.current!;

    async function open() {
      const { events, missing } = await loadEvents(sessionId, abort.signal);
      setMissing(missing);
      if (events.length < 2) throw new Error("This visit has no recording to play");

      // Loaded here because it needs a browser, and pages are prerendered without one.
      const { Replayer } = await import("@rrweb/replay");
      abort.signal.throwIfAborted();
      // It rebuilds the page in an iframe whose sandbox does not allow scripts.
      const replayer = new Replayer(events as ConstructorParameters<typeof Replayer>[0], { root });
      player.current = replayer;
      replayer.iframe.title = "Recorded page";
      replayer.on("resize", (size) => fit(root, replayer, size as { width: number; height: number }));
      replayer.on("finish", () => setState("finished"));
      replayer.play();
      setState("playing");
    }

    open().catch((e: Error) => {
      if (!abort.signal.aborted) setError(e.message);
    });
    return () => {
      abort.abort();
      player.current?.destroy();
      player.current = null;
    };
  }, [sessionId]);

  function toggle() {
    const replayer = player.current!;
    if (state === "playing") {
      replayer.pause();
      setState("paused");
    } else {
      replayer.play(state === "finished" ? 0 : replayer.getCurrentTime());
      setState("playing");
    }
  }

  return (
    <>
      <p><a href={link("/recordings")}>All recordings</a></p>
      {error && <p role="alert">{error}</p>}
      {!error && state === "loading" && <p>Loading…</p>}
      {missing > 0 && <p>Part of this recording is missing.</p>}
      {state !== "loading" && (
        <button type="button" onClick={toggle}>
          {{ playing: "Pause", paused: "Play", finished: "Play again" }[state]}
        </button>
      )}
      <div ref={stage} className="stage" />
    </>
  );
}
