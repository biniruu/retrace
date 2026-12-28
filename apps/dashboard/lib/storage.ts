import { env } from "cloudflare:workers";

// The only module that touches Cloudflare bindings, so that moving off vinext
// changes one file.
export const db = () => env.DB;
export const replays = () => env.REPLAYS;
export const accessConfig = () => ({
  issuer: env.ACCESS_ISSUER as string,
  audience: env.ACCESS_AUDIENCE as string,
});
