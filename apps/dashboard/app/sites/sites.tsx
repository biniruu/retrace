"use client";

import { useState } from "react";
import type { Usage } from "../../lib/usage";
import { formatBytes, formatTime } from "../ui/format";
import { Frame, type View } from "../ui/frame";
import { Scroll } from "../ui/scroll";
import { useApi } from "../ui/use-api";
import { SiteForm } from "./form";

export const SitesPage = () => (
  <Frame
    title="Sites" hasRange={false}
    empty={({ reloadSites, setQuery }) => (
      <>
        <h2>Add your first site</h2>
        <SiteForm onSaved={(id) => { setQuery({ site: id }); reloadSites(); }} />
        <UsagePanel />
      </>
    )}
  >
    {(view) => <Sites {...view} />}
  </Frame>
);

function Sites({ site, sites, ingestOrigin, reloadSites, query, setQuery, link }: View) {
  const isAdding = query.has("add");
  const onSaved = (id: string) => {
    setQuery({ site: id, add: null });
    reloadSites();
  };
  return (
    <>
      <Scroll label="List of sites">
        <table>
          <thead>
            <tr><th scope="col">Name</th><th scope="col">Key</th><th scope="col">Last data received</th><th scope="col">Consent</th></tr>
          </thead>
          <tbody>
            {sites.map((row) => (
              <tr key={row.id}>
                <td><a href={link("/sites", { site: row.id })}>{row.name}</a>{row.isArchived && " (archived)"}</td>
                <td>{row.key}</td>
                <td>{row.lastDataAt === null ? "Nothing yet" : formatTime(row.lastDataAt, row.timezone)}</td>
                <td>{row.consentMode}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Scroll>
      {isAdding ? (
        <section aria-labelledby="form-title">
          <h2 id="form-title">Add a site</h2>
          <SiteForm onSaved={onSaved} onCancel={() => setQuery({ add: null })} />
        </section>
      ) : (
        <>
          <p><button type="button" onClick={() => setQuery({ add: "1" })}>Add a site</button></p>
          <section aria-labelledby="install-title">
            <h2 id="install-title">Install on {site.name}</h2>
            <Snippet siteKey={site.key} ingestOrigin={ingestOrigin} />
          </section>
          <section aria-labelledby="form-title">
            <h2 id="form-title">Settings of {site.name}</h2>
            <SiteForm key={site.id} site={site} onSaved={onSaved} />
          </section>
        </>
      )}
      <UsagePanel />
    </>
  );
}

function Snippet({ siteKey, ingestOrigin }: { siteKey: string; ingestOrigin: string }) {
  const [message, setMessage] = useState("");
  const host = ingestOrigin || "https://INGEST_HOST";
  const snippet = `<script async src="${host}/r.js" data-site="${siteKey}"></script>`;
  const copy = () => navigator.clipboard.writeText(snippet)
    .then(() => setMessage("Copied"), () => setMessage("Copying failed. Select the text instead."));
  return (
    <>
      <p>Put this in the <code>&lt;head&gt;</code> of every page to record:</p>
      <pre id="snippet" tabIndex={0} role="region" aria-label="Snippet"><code>{snippet}</code></pre>
      <p><button type="button" onClick={copy}>Copy</button> <span role="status">{message}</span></p>
      {!ingestOrigin && <p>Replace INGEST_HOST with the address of the ingest Worker. Set RETRACE_INGEST_ORIGIN when deploying to have it filled in.</p>}
      <p>If the site has a Content Security Policy, allow <code>{host}</code> in <code>script-src</code> and <code>connect-src</code>.</p>
    </>
  );
}

const USAGE_LABELS = { replays: "Replays stored", database: "Database", today: "Replays received today (UTC)" };

function UsagePanel() {
  const { data, error } = useApi<{ usage: Usage }>("/api/usage");
  return (
    <section aria-labelledby="usage-title">
      <h2 id="usage-title">Use of the free plan, all sites</h2>
      {error && <p role="alert">{error}</p>}
      {!data && !error && <p>Loading…</p>}
      {data && (
        <dl className="usage">
          {data.usage.map(({ name, bytes, limit }) => (
            <div key={name}>
              <dt id={`usage-${name}`}>{USAGE_LABELS[name]}</dt>
              <dd>
                <meter aria-labelledby={`usage-${name}`} value={bytes} max={limit} high={limit * 0.8} />
                {formatBytes(bytes)} of {formatBytes(limit)}
              </dd>
            </div>
          ))}
        </dl>
      )}
      <p className="hint">New replays are refused once today&apos;s limit is reached. Statistics continue.</p>
    </section>
  );
}
