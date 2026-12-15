import assert from "node:assert/strict";
import { stub } from "../packages/stubd/src";

for (const count of [10, 100, 1000]) {
  const routes = Array.from({ length: count }, (_, i) => ({
    method: "GET",
    path: "/items/" + i + "/:id",
    response: { json: { id: "{{params.id}}" } },
  }));
  const start = performance.now();
  await using server = await stub({ fixture: { version: 1, routes } });
  const ready = performance.now();
  assert.equal((await server.apply({ version: 1, routes })).unchanged, count);
  const reloaded = performance.now();
  routes[0] = {
    method: "GET",
    path: "/items/0/:id",
    response: { json: { id: "updated" } },
  };
  assert.equal((await server.apply({ version: 1, routes })).updated, 1);
  const edited = performance.now();
  assert.equal((await server.export()).routes.length, count);
  const exported = performance.now();
  for (let i = 0; i < 100; i++)
    assert.deepEqual(await (await fetch(server.url + "/items/1/42")).json(), {
      id: "42",
    });
  console.log(
    JSON.stringify({
      count,
      startMs: ready - start,
      reloadMs: reloaded - ready,
      editMs: edited - reloaded,
      exportMs: exported - edited,
      template100Ms: performance.now() - exported,
    }),
  );
}
