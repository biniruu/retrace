import { startPlatform } from "../harness.ts";

/** Runs once before all browser tests: both built Workers and the sample site, on empty storage. */
export default async function setup() {
  const platform = await startPlatform({ sampleSite: true });
  return () => platform.stop();
}
