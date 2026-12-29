// The recorded visits, one file each. `pnpm demo:record` writes them from what
// the real tracker sent and the real ingest Worker stored.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";

const FOLDER = fileURLToPath(new URL("recordings/", import.meta.url));
/** The demo's only site: its ID, and its public key. */
export const DEMO_SITE = "fern-and-field";
/** The address that the demo shows for the sample site. `.example` can belong to nobody. */
export const DEMO_ORIGIN = "https://fern-and-field.example";

type Value = string | number | null;
export type Row = Record<string, Value>;
type ReplayEvent = { timestamp: number };

export type Recording = {
  session: Row;
  pageviews: Row[];
  clicks: Row[];
  move_grids: Row[];
  events: Row[];
  /** The recorder's events of each page view, by its ID. */
  replays: Record<string, ReplayEvent[]>;
};

/** Addresses on the computer that made the recording mean nothing to anyone else. */
const withoutLocal = (text: string) =>
  text.replaceAll("http://localhost:3004", DEMO_ORIGIN).replaceAll("http://localhost:3002", "https://retrace.example").replaceAll("sample-site", DEMO_SITE);

export function saveRecording(name: string, recording: Recording) {
  mkdirSync(FOLDER, { recursive: true });
  writeFileSync(`${FOLDER}${name}.json.gz`, gzipSync(withoutLocal(JSON.stringify(recording)), { level: 9 }));
}

export const readRecordings = (): (Recording & { name: string })[] =>
  readdirSync(FOLDER).filter((file) => file.endsWith(".json.gz")).sort().map((file) => ({
    name: file.slice(0, -".json.gz".length), ...JSON.parse(gunzipSync(readFileSync(`${FOLDER}${file}`)).toString()),
  }));
