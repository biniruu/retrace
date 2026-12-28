"use client";

import { useEffect, useState } from "react";

type Probe = {
  days: { day: string; views: number }[];
  pages: { path: string; views: number }[];
  lastCron: { ran_at: number; deleted: number } | null;
};

export function Probe() {
  const [data, setData] = useState<Probe>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    fetch("/api/probe")
      .then(async (res) => {
        if (!res.ok) throw new Error(res.status === 401 ? "Not signed in" : `Error ${res.status}`);
        setData(await res.json());
      })
      .catch((e: Error) => setError(e.message));
  }, []);

  if (error) return <p role="alert">{error}</p>;
  if (!data) return <p>Loading…</p>;
  return (
    <>
      <p>
        {data.days.reduce((n, d) => n + d.views, 0)} generated page views over {data.days.length} days
      </p>
      <p>Last cleanup: {data.lastCron ? new Date(data.lastCron.ran_at).toISOString() : "never"}</p>
      <ol>
        {data.pages.map((p) => (
          <li key={p.path}>
            {p.path}: {p.views}
          </li>
        ))}
      </ol>
    </>
  );
}
