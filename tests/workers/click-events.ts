import assert from "node:assert/strict";
import { test } from "node:test";
import { changeApi, getApi } from "./platform.ts";

test("a click event is added once by name, listed for its site, and deleted", async () => {
  const add = (site: string, body: unknown) => changeApi("POST", `/api/click-events?site=${site}`, body);
  const list = async (site: string) => ((await (await getApi(`/api/click-events?site=${site}`)).json()) as { clickEvents: { id: string; name: string }[] }).clickEvents;

  const added = await add("other", { name: "Buy", selector: "#buy", extra: 1 });
  assert.equal(added.status, 201);
  const { id } = (await added.json()) as { id: string };
  assert.equal((await add("other", { name: "Buy", selector: "#other" })).status, 409);
  assert.equal((await add("none", { name: "Buy", selector: "#buy" })).status, 409);
  assert.equal((await add("other", { name: "a".repeat(65), selector: "#buy" })).status, 400);

  assert.deepEqual((await list("other")).map((rule) => [rule.id, rule.name]), [[id, "Buy"]]);
  assert.deepEqual(await list("sample"), []);
  assert.equal((await changeApi("DELETE", `/api/click-events/${id}`)).status, 204);
  assert.deepEqual(await list("other"), []);
});
