import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { promisify } from "node:util";
import { INGEST, query, storedFiles } from "../harness.ts";
import { localEnv, root } from "../../scripts/local.ts";
import { serve } from "./serve.ts";
import { expect, test } from "./visit.ts";

/** The code blocks of the install guide, in order. */
const blocks = [...readFileSync(`${root}docs/INSTALL.md`, "utf8").matchAll(/^```\w*\n([\s\S]*?)^```$/gm)].map((match) => match[1].trim());

test("following only the install guide gets a new page recording", async ({ visitor, admin }) => {
  expect(blocks).toHaveLength(5);
  const [command, script, policy, personal, events] = blocks;
  // The guide's own key and port, except that each browser needs its own.
  const key = `my-page-${randomBytes(4).toString("hex")}`;
  expect(command).toContain("--key my-page ");
  expect(script).toContain('data-site="my-page"');
  expect(script).toContain(`${INGEST}/r.js`);

  const site = await serve({
    "/page.js": `document.querySelector("#sign-up").addEventListener("click", () => {${events}});`,
    "/": `<!doctype html><html lang="en"><head><title>Mine</title>${script.replace("my-page", key)}</head><body>
      <h1>My own page</h1>${personal}<button id="sign-up">Sign up</button>
      <button id="privacy-choices">Privacy choices</button><script src="/page.js"></script></body></html>`,
  }, { "content-security-policy": policy });
  try {
    // The Workers use the same local database, which can be busy for a moment.
    await expect(() => promisify(execFile)("sh", ["-c", command.replace("my-page", key).replace("http://localhost:8080", site.origin)], { cwd: root, env: localEnv() }))
      .toPass();

    const page = await visitor.newPage();
    const refused: string[] = [];
    page.on("console", (message) => { if (/Content.Security.Policy/i.test(message.text())) refused.push(message.text()); });
    await page.goto(site.origin);
    await page.getByRole("button", { name: "Accept" }).click();
    await page.locator("#sign-up").click();
    await page.locator("#privacy-choices").click();
    await expect(page.getByRole("dialog")).toBeVisible();

    const [{ id: siteId }] = query<{ id: string }>("SELECT id FROM sites WHERE public_key = ?", key);
    await expect(async () => {
      await page.evaluate(() => dispatchEvent(new Event("pagehide")));
      expect(storedFiles(`replays/${siteId}/`).length).toBeGreaterThan(0);
    }).toPass();
    await expect.poll(() => query("SELECT name, props FROM events WHERE site_id = ?", siteId)).toEqual([{ name: "signup", props: '{"plan":"free"}' }]);
    await page.close();
    expect(refused).toEqual([]);

    const [session] = query<{ id: string }>("SELECT id FROM sessions WHERE site_id = ?", siteId);
    const dashboard = await admin.newPage();
    await dashboard.goto(`/replay?session=${session.id}`);
    const replayed = dashboard.frameLocator("iframe").first();
    await expect(replayed.getByRole("heading", { name: "My own page" })).toBeVisible();
    await expect(replayed.locator("body")).not.toContainText("Anna");
    await expect(replayed.locator("p.rr-mask")).toContainText("***");
  } finally {
    site.close();
  }
});
