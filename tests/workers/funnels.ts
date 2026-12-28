import assert from "node:assert/strict";
import { test } from "node:test";
import { addCounted, day, FUNNELS } from "../fixtures/counted.ts";
import { execute } from "../harness.ts";
import { changeApi, getApi } from "./platform.ts";

type Group = { name: string | null; steps: { sessions: number; medianMs: number | null }[] };
const get = async <Data>(path: string) => (await (await getApi(path)).json()) as Data;

test("funnels have the counts made by hand, and their drop-offs are the right sessions", async () => {
  const site = "counted-funnels";
  const sessions = addCounted(execute, site);
  const period = `site=${site}&from=${day(6)}&to=${day(0)}`;
  for (const { name, steps, all, device, referrer, stopped } of FUNNELS) {
    const added = await changeApi("POST", `/api/funnels?site=${site}`, { name, steps });
    assert.equal(added.status, 201);
    const { id } = (await added.json()) as { id: string };
    const { funnel, counts } = await get<{ funnel: unknown; counts: Record<string, Group[]> }>(`/api/funnels/${id}?${period}`);
    assert.deepEqual(funnel, { id, name, steps });
    const plain = (groups: Group[]) => Object.fromEntries(groups.map((group) => [group.name ?? "none", group.steps.map((step) => [step.sessions, step.medianMs])]));
    assert.deepEqual(plain(counts.all), { none: all }, name);
    assert.deepEqual(plain(counts.device), device, name);
    assert.deepEqual(plain(counts.referrer), referrer, name);

    for (const [i, names] of stopped.entries()) {
      const list = await get<{ sessions: { id: string }[] }>(`/api/sessions?${period}&funnel=${id}&stopped=${i + 1}`);
      assert.deepEqual(list.sessions.map((row) => row.id), names.map((one) => sessions[one]), `${name}: ${i + 1}`);
    }
    // Together with another filter.
    const none = await get<{ sessions: unknown[] }>(`/api/sessions?${period}&funnel=${id}&stopped=1&device=tablet`);
    assert.deepEqual(none.sessions, []);
    for (const wrong of ["", "&stopped=0", "&stopped=3", "&stopped=x"]) {
      assert.equal((await getApi(`/api/sessions?${period}&funnel=${id}${wrong}`)).status, 400, wrong);
    }
    assert.equal((await getApi(`/api/sessions?${period.replace(site, "sample")}&funnel=${id}&stopped=1`)).status, 400);
  }
});

test("a funnel is changed and deleted, and the longest one can be counted", async () => {
  const path = "/api/funnels?site=other";
  const steps = Array.from({ length: 8 }, (_, i) => ({ type: "page", path: `/a${i}/*/b` }));
  const { id } = (await (await changeApi("POST", path, { name: "Long", steps })).json()) as { id: string };
  const period = `site=other&from=${day(6)}&to=${day(0)}`;
  assert.equal((await getApi(`/api/funnels/${id}?${period}`)).status, 200);
  assert.equal((await getApi(`/api/sessions?${period}&funnel=${id}&stopped=7&path=/x*y&device=mobile&country=NL&referrer=a&min=1&max=2&returning=1&before=1-${"0".repeat(32)}`)).status, 200);

  const input = { name: "Short", steps: steps.slice(0, 2) };
  assert.equal((await changeApi("PUT", `/api/funnels/${id}`, input)).status, 204);
  assert.deepEqual(await get(path), { funnels: [{ id, ...input }] });
  assert.equal((await changeApi("DELETE", `/api/funnels/${id}`)).status, 204);
  assert.equal((await changeApi("PUT", `/api/funnels/${id}`, input)).status, 404);
  assert.deepEqual(await get(path), { funnels: [] });
  assert.equal((await changeApi("POST", "/api/funnels?site=none", input)).status, 409);
});
