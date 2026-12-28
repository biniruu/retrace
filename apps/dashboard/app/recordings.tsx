"use client";

import type { SessionRow } from "../lib/sessions";
import { useApi } from "./use-api";

export function Recordings() {
  const { data, error } = useApi<{ sessions: SessionRow[] }>("/api/sessions");

  if (error) return <p role="alert">{error}</p>;
  if (!data) return <p>Loading…</p>;
  if (data.sessions.length === 0) return <p>No visits in the last 30 days.</p>;
  return (
    <table>
      <thead>
        <tr>
          <th scope="col">Time</th>
          <th scope="col">Site</th>
          <th scope="col">Entry page</th>
          <th scope="col">Pages</th>
          <th scope="col">Replay</th>
        </tr>
      </thead>
      <tbody>
        {data.sessions.map((session) => (
          <tr key={session.id}>
            <td>{new Date(session.startedAt).toLocaleString()}</td>
            <td>{session.site}</td>
            <td>{session.entryPath}</td>
            <td>{session.pageviews}</td>
            <td>{session.chunks > 0 ? <a href={`/replay?session=${session.id}`}>Watch</a> : "Not recorded"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
