import { addCounted } from "../fixtures/counted.ts";
import { execute, startPlatform } from "../harness.ts";

/** Runs once before all browser tests: both built Workers and the sample site, on empty storage. */
export default async function setup() {
  const platform = await startPlatform({ sampleSite: true });
  addCounted(execute);
  // Signs the `admin` browser in. See visit.ts.
  process.env.E2E_ACCESS_TOKEN = await platform.token({ expires: "1h" });
  return () => platform.stop();
}
