import type { Replayer } from "@rrweb/replay";
import { FULL_SNAPSHOT, type ReplayEvent } from "./timeline";

type ReplayerClass = typeof Replayer;
type RawEvent = Parameters<Replayer["addEvent"]>[0];

const SNAPSHOT_WITHIN_MS = 3000;

export type Status = "playing" | "paused" | "waiting" | "finished";

/** rrweb's player, which more events can be added to while it plays. Times are milliseconds from the start. */
export class Playback {
  readonly start: number;
  readonly replayer: Replayer;
  isSkipping = false;
  private isPlaying = true;
  private isComplete = false;
  private isFinished = false;
  private loadedEnd: number;
  /** Where to go on once enough has loaded. */
  private waitingAt: number | null = null;
  private skipsInactivity = true;

  /** `expectedEnd` is used until everything has loaded. */
  constructor(Player: ReplayerClass, root: HTMLElement, events: ReplayEvent[], private readonly expectedEnd: number, private readonly onChange: () => void) {
    this.start = events[0].timestamp;
    this.loadedEnd = events.at(-1)!.timestamp - this.start;
    // It rebuilds the page in an iframe whose sandbox does not allow scripts.
    this.replayer = new Player(events as RawEvent[], { root, skipInactive: true, mouseTail: false });
    this.replayer.iframe.title = "Recorded page";
    // It repeats what had the focus in the page, which would take the keyboard away from the player.
    this.replayer.on("fullsnapshot-rebuilded", () => {
      const page = this.replayer.iframe.contentWindow as (Window & typeof globalThis) | null;
      if (page) page.HTMLElement.prototype.focus = () => {};
    });
    this.replayer.on("finish", () => this.reachEnd());
    this.replayer.on("skip-start", () => { this.isSkipping = true; onChange(); });
    this.replayer.on("skip-end", () => { this.isSkipping = false; onChange(); });
  }

  get status(): Status {
    if (this.waitingAt !== null) return "waiting";
    return this.isFinished ? "finished" : this.isPlaying ? "playing" : "paused";
  }

  get end(): number {
    return this.isComplete ? this.loadedEnd : Math.max(this.loadedEnd, this.expectedEnd - this.start);
  }

  get time(): number {
    if (this.waitingAt !== null) return this.waitingAt;
    return this.isFinished ? this.loadedEnd : Math.max(0, Math.min(this.replayer.getCurrentTime(), this.loadedEnd));
  }

  play() {
    this.isPlaying = true;
    this.seek(this.isFinished ? 0 : this.time);
  }

  pause() {
    this.isPlaying = false;
    if (this.waitingAt === null) this.replayer.pause();
    this.onChange();
  }

  seek(time: number) {
    const target = Math.max(0, Math.min(time, this.end));
    // Otherwise it would go on at the speed of the inactive stretch it was in.
    if (this.isSkipping) this.applySkipping();
    this.isFinished = false;
    if (this.isComplete && target >= this.loadedEnd) {
      // Up to and including the last event.
      this.replayer.pause(this.loadedEnd + 1);
      this.finish();
    } else if (target > this.loadedEnd) {
      this.waitingAt = target;
      this.replayer.pause();
    } else {
      this.waitingAt = null;
      if (this.isPlaying) this.replayer.play(target);
      else this.replayer.pause(target);
    }
    this.onChange();
  }

  /** Go to a page. Its first snapshot comes a little after the visitor got there. */
  seekToPage(time: number) {
    const from = this.start + time;
    const snapshot = this.replayer.events.find(({ type, timestamp }) => type === FULL_SNAPSHOT && timestamp >= from);
    this.seek(snapshot && snapshot.timestamp - from < SNAPSHOT_WITHIN_MS ? snapshot.timestamp - this.start + 1 : time);
  }

  setSpeed(speed: number) {
    this.replayer.setConfig({ speed });
    this.applySkipping();
  }

  setSkipping(isOn: boolean) {
    this.skipsInactivity = isOn;
    this.applySkipping();
  }

  add(events: ReplayEvent[]) {
    for (const event of events) this.replayer.addEvent(event as RawEvent);
    if (events.length > 0) this.loadedEnd = events.at(-1)!.timestamp - this.start;
    this.goOn();
  }

  /** Nothing more will be added. */
  complete() {
    this.isComplete = true;
    this.goOn();
    this.onChange();
  }

  destroy() {
    this.replayer.destroy();
  }

  private goOn() {
    if (this.waitingAt === null) return;
    if (this.isComplete || this.waitingAt < this.loadedEnd) this.seek(this.waitingAt);
  }

  private reachEnd() {
    if (this.isComplete) this.finish();
    else {
      this.waitingAt = this.loadedEnd;
      this.onChange();
    }
  }

  private finish() {
    this.waitingAt = null;
    this.isFinished = true;
    this.isPlaying = false;
    this.onChange();
  }

  /** Turning it off first ends a stretch that is being skipped now. */
  private applySkipping() {
    this.replayer.setConfig({ skipInactive: false });
    if (this.skipsInactivity) this.replayer.setConfig({ skipInactive: true });
  }
}
