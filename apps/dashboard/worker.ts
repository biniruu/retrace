import app from "vinext/server/fetch-handler";

// Adds security headers to everything that vinext answers.

/** The scripts written into a page, which are the same for everyone because pages are built in advance. */
async function inlineScriptHashes(html: string): Promise<string[]> {
  const scripts = [...html.matchAll(/<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((match) => match[1]);
  return Promise.all(scripts.map(async (script) => {
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(script));
    return `'sha256-${btoa(String.fromCharCode(...new Uint8Array(hash)))}'`;
  }));
}

/**
 * Only the dashboard's own scripts run. The frame that shows a recorded page
 * inherits this, and that page needs its own styles, and its images and fonts
 * from the live site.
 */
function pagePolicy(hashes: string[], isLocal: boolean): string {
  const live = `https: data: blob:${isLocal ? " http://localhost:*" : ""}`;
  return [
    "default-src 'none'", `script-src 'self' ${hashes.join(" ")}`, "connect-src 'self'",
    `style-src 'self' 'unsafe-inline' ${live}`, `img-src 'self' ${live}`, `font-src ${live}`, `media-src ${live}`,
    "form-action 'self'", "base-uri 'none'", "frame-ancestors 'none'",
  ].join("; ");
}

export default {
  async fetch(request, env, ctx) {
    const answer: Response = await app.fetch(request, env, ctx);
    const headers = new Headers(answer.headers);
    headers.set("x-content-type-options", "nosniff");
    // Images in a replay must not tell the live site which session is being watched.
    headers.set("referrer-policy", "no-referrer");
    let body: BodyInit | null = answer.body;
    // The development server adds scripts of its own. A 304 would replace the page's policy.
    if (!import.meta.env.DEV && answer.status !== 304) {
      if (headers.get("content-type")?.startsWith("text/html")) {
        const html = await answer.text();
        body = html;
        headers.set("content-security-policy", pagePolicy(await inlineScriptHashes(html), new URL(request.url).hostname === "localhost"));
      } else headers.set("content-security-policy", "default-src 'none'; frame-ancestors 'none'; sandbox");
    }
    return new Response(body, { status: answer.status, statusText: answer.statusText, headers });
  },
} satisfies ExportedHandler<Env>;
