import { useCallback, useMemo, useSyncExternalStore } from "react";

const CHANGED = "retrace-query";

const subscribe = (notify: () => void) => {
  window.addEventListener("popstate", notify);
  window.addEventListener(CHANGED, notify);
  return () => {
    window.removeEventListener("popstate", notify);
    window.removeEventListener(CHANGED, notify);
  };
};

export type Changes = Record<string, string | null>;

/** A copy of `query` with changes made. Null takes a parameter out. */
export function changed(query: URLSearchParams, changes: Changes): URLSearchParams {
  const next = new URLSearchParams(query);
  for (const [name, value] of Object.entries(changes)) {
    if (value === null || value === "") next.delete(name);
    else next.set(name, value);
  }
  return next;
}

/** The address's query, where pages keep what is chosen. Null until the page runs in a browser. */
export function useQuery() {
  const search = useSyncExternalStore(subscribe, () => location.search, () => null);
  const query = useMemo(() => (search === null ? null : new URLSearchParams(search)), [search]);
  const setQuery = useCallback((changes: Changes) => {
    const next = changed(new URLSearchParams(location.search), changes).toString();
    history.pushState(history.state, "", next ? `?${next}` : location.pathname);
    window.dispatchEvent(new Event(CHANGED));
  }, []);
  return { query, setQuery };
}
