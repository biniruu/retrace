import { useEffect, useState } from "react";

/** Read JSON from this dashboard's API. */
export async function getJson<Data>(path: string, signal?: AbortSignal): Promise<Data> {
  const res = await fetch(path, { signal });
  if (!res.ok) throw new Error(res.status === 401 ? "Not signed in" : `Error ${res.status}`);
  return res.json();
}

/** Load once, when the page opens. */
export function useApi<Data>(path: string) {
  const [data, setData] = useState<Data>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    const abort = new AbortController();
    getJson<Data>(path, abort.signal).then(setData, (e: Error) => {
      if (!abort.signal.aborted) setError(e.message);
    });
    return () => abort.abort();
  }, [path]);
  return { data, error };
}
