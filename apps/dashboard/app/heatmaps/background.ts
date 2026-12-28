import { FULL_SNAPSHOT, META, type ReplayEvent } from "../replay/timeline";
import { loadChunk } from "../replay/load";

/** A recorded page as it was when it opened, in a frame that runs no scripts. It is as large as the visitor's window. */
export type Background = {
  document: Document;
  width: number;
  height: number;
  pageWidth: number;
  pageHeight: number;
  scrollTo(top: number): void;
  scale(factor: number): void;
  /** Called when images or styles arrive, which can move everything. */
  onLayout(listener: () => void): void;
  destroy(): void;
};

type Snapshot = { sessionId: string; pageviewId: string };

export async function openBackground(root: HTMLElement, { sessionId, pageviewId }: Snapshot, signal: AbortSignal): Promise<Background> {
  const [{ Replayer }, events] = await Promise.all([
    import("@rrweb/replay"),
    loadChunk(sessionId, { pageviewId, seq: 0 }, signal),
  ]);
  signal.throwIfAborted();
  const at = events.findIndex(({ type }) => type === FULL_SNAPSHOT);
  const meta = events[at - 1];
  if (at < 1 || meta.type !== META) throw new Error("The recording of this page is damaged");
  const { width, height } = meta.data as { width: number; height: number };

  const replayer = new Replayer([meta, events[at]] as ConstructorParameters<typeof Replayer>[0], { root, mouseTail: false });
  replayer.iframe.title = "Recorded page";
  const rebuilt = new Promise((resolve) => replayer.on("fullsnapshot-rebuilded", resolve));
  // Just after the snapshot, so that it is there.
  replayer.pause((events[at] as ReplayEvent).timestamp - meta.timestamp + 1);
  await Promise.race([rebuilt, new Promise((resolve) => setTimeout(resolve, 1000))]);
  if (signal.aborted) {
    replayer.destroy();
    signal.throwIfAborted();
  }

  const page = replayer.iframe.contentDocument!;
  replayer.iframe.style.display = "block";
  replayer.wrapper.style.transformOrigin = "0 0";
  const listeners = new AbortController();
  return {
    document: page, width, height,
    get pageWidth() { return page.documentElement.scrollWidth; },
    get pageHeight() { return page.documentElement.scrollHeight; },
    scrollTo: (top) => replayer.iframe.contentWindow!.scrollTo({ top, left: 0, behavior: "instant" }),
    scale: (factor) => { replayer.wrapper.style.transform = `scale(${factor})`; },
    onLayout: (listener) => page.addEventListener("load", listener, { capture: true, signal: listeners.signal }),
    destroy() {
      listeners.abort();
      replayer.destroy();
    },
  };
}
