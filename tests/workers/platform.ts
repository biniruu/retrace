import assert from "node:assert/strict";
import { after, before } from "node:test";
import { DASHBOARD, makeBatch, type Platform, postBatch, startPlatform } from "../harness.ts";

export { recent } from "./routes.ts";

// Building and starting both Workers takes several seconds, so every file in
// this folder shares one pair. `tests/platform.test.ts` loads them all.
export let platform: Platform;
before(async () => { platform = await startPlatform(); });
after(() => platform?.stop());

export const api = async (path: string, token?: string, init: RequestInit = {}) =>
  fetch(`${DASHBOARD}${path}`, { ...init, headers: { ...init.headers, ...(token && { "cf-access-jwt-assertion": token }) } });

/** The same, signed in. */
export const getApi = async (path: string) => api(path, await platform.token());

/** Change something, signed in, as the dashboard's own page would. */
export const changeApi = async (method: string, path: string, body?: unknown) =>
  api(path, await platform.token(), {
    method, headers: { "sec-fetch-site": "same-origin" }, ...(body !== undefined && { body: JSON.stringify(body) }),
  });

/** A stored session, to which chunks can be added. */
export async function newSession() {
  const batch = makeBatch();
  assert.equal((await postBatch(batch)).status, 204);
  return { id: batch.session.id, pageview: batch.events[0].id };
}
