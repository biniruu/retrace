import { env } from "cloudflare:workers";

// The only module that touches Cloudflare bindings, so that moving off vinext
// changes one file.
export const db = () => env.DB;
export const replays = () => env.REPLAYS;
/** Where tracked sites load the script from, for the install snippet. */
export const ingestOrigin = () => env.INGEST_ORIGIN as string;
/** Whether everyone may read, and nobody may change anything: SPEC.md section 10. */
export const isDemo = () => (env.DEMO as string) === "true";
export const accessConfig = () => ({
  issuer: env.ACCESS_ISSUER as string,
  audience: env.ACCESS_AUDIENCE as string,
});
