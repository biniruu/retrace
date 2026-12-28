import { useCallback, useEffect, useState } from "react";

/** An answer that is not a success. `fields` are the names of wrong inputs. */
export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly fields: string[]) {
    super(message);
  }
}

async function checked(res: Response): Promise<Response> {
  if (res.ok) return res;
  const { error, fields } = await res.json().catch(() => ({})) as { error?: string; fields?: string[] };
  throw new ApiError(error ?? `Error ${res.status}`, res.status, fields ?? []);
}

/** Read JSON from this dashboard's API. */
export const getJson = async <Data>(path: string, signal?: AbortSignal): Promise<Data> =>
  (await checked(await fetch(path, { signal }))).json();

/** Waits before another try, when the server was at fault. D1 can fail for a moment. */
const RETRY_MS = [300, 1000];

/** Change something, and return the answer's JSON if it has any. */
export async function send<Data = null>(method: "POST" | "PUT" | "DELETE", path: string, body?: unknown): Promise<Data> {
  const run = () => fetch(path, {
    method, ...(body !== undefined && { body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
  });
  let answer = await run();
  for (const wait of RETRY_MS) {
    // Adding something twice is not the same as adding it once, unlike the other changes.
    if (answer.status < 500 || method === "POST") break;
    await new Promise((resolve) => setTimeout(resolve, wait));
    answer = await run();
  }
  const res = await checked(answer);
  return res.status === 204 ? (null as Data) : res.json();
}

/** Load `path` now and whenever it changes. Nothing is loaded while it is null. */
export function useApi<Data>(path: string | null) {
  const [answer, setAnswer] = useState<{ path: string; data?: Data; error?: string }>();
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (path === null) return;
    const abort = new AbortController();
    getJson<Data>(path, abort.signal).then((data) => setAnswer({ path, data }), (e: Error) => {
      if (!abort.signal.aborted) setAnswer({ path, error: e.message });
    });
    return () => abort.abort();
  }, [path, round]);
  const reload = useCallback(() => setRound((count) => count + 1), []);
  // What belongs to another path is never shown for this one.
  const current = answer?.path === path ? answer : undefined;
  return { data: current?.data, error: current?.error, reload };
}
