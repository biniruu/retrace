"use client";

import type { SessionRow } from "../../lib/sessions";
import { formatTime } from "../ui/format";
import { Frame, type View } from "../ui/frame";
import { useApi } from "../ui/use-api";

export const RecordingsPage = () => <Frame title="Recordings">{(view) => <Recordings {...view} />}</Frame>;

function Recordings({ site, from, to, link }: View) {
  const { data, error } = useApi<{ sessions: SessionRow[] }>(`/api/sessions?${new URLSearchParams({ site: site.id, from, to })}`);

  if (error) return <p role="alert">{error}</p>;
  if (!data) return <p>Loading…</p>;
  if (data.sessions.length === 0) return <p>No visits in these dates. Recordings are kept for 30 days.</p>;
  return (
    <div className="scroll">
      <table>
        <thead>
          <tr>
            <th scope="col">Time</th>
            <th scope="col">Entry page</th>
            <th scope="col">Pages</th>
            <th scope="col">Replay</th>
          </tr>
        </thead>
        <tbody>
          {data.sessions.map((session) => (
            <tr key={session.id}>
              <td>{formatTime(session.startedAt, site.timezone)}</td>
              <td>{session.entryPath}</td>
              <td>{session.pageviews}</td>
              <td>{session.chunks > 0 ? <a href={link("/replay", { session: session.id })}>Watch</a> : "Not recorded"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
