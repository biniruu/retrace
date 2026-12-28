import { query } from "../harness.ts";
import { expect, pageviewsOf, test, visit } from "./visit.ts";

test("a visit is stored without its query string or fragment", async ({ visitor }) => {
  const page = await visitor.newPage();
  const sent: string[] = [];
  page.on("request", (req) => {
    if (new URL(req.url()).port === "3002") sent.push(req.url(), JSON.stringify(req.headers()), req.postData() ?? "");
  });
  const sessionId = await visit(page, "/?email=x@example.test#top");

  expect(pageviewsOf(sessionId)).toEqual([{ id: expect.any(String), path: "/", is_entry: 1 }]);
  const rows = [...query("SELECT * FROM sessions"), ...query("SELECT * FROM pageviews")];
  for (const text of [JSON.stringify(rows), sent.join("\n")]) expect(text).not.toMatch(/example\.test|#top/);
});

test("a second page in the same tab joins the session, and a new tab starts its own", async ({ visitor }) => {
  const page = await visitor.newPage();
  const first = await visit(page);
  expect(await visit(page, "/?again")).toBe(first);
  expect(pageviewsOf(first).map((row) => row.is_entry)).toEqual([1, 0]);
  expect(await visit(await visitor.newPage())).not.toBe(first);
});

test("the tracker adds no globals and reports no errors when it cannot send", async ({ visitor }) => {
  const page = await visitor.newPage();
  const errors: Error[] = [];
  page.on("pageerror", (error) => errors.push(error));

  await page.route("**/r.js", (route) => route.abort());
  await page.goto("http://localhost:3004");
  const globals = () => page.evaluate(() => Object.getOwnPropertyNames(window).sort());
  const without = await globals();

  await page.unroute("**/r.js");
  await page.route("**/v1/events", (route) => route.abort());
  const failed = page.waitForEvent("requestfailed");
  await page.goto("http://localhost:3004");
  await failed;
  expect(await globals()).toEqual(without);
  expect(errors).toEqual([]);
});
