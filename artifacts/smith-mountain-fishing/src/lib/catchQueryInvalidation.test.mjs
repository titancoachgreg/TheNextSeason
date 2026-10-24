import assert from "node:assert/strict";
import test from "node:test";
import { QueryClient } from "@tanstack/react-query";
import { invalidateCatchDataQueries } from "./catchQueryInvalidation.ts";

test("catch changes invalidate paged catch lists and every saved-spot summary source", async () => {
  const client = new QueryClient();
  const queryKeys = [
    ["/api/catches", { limit: 200 }, "group-a"],
    ["/api/catches", { limit: 200, offset: 200 }, "group-a"],
    ["/api/stats/summary", { savedLocationId: "spot-a" }],
    ["/api/stats/timeline", { savedLocationId: "spot-a" }],
  ];
  for (const key of queryKeys) client.setQueryData(key, { stale: false });

  await invalidateCatchDataQueries(client);

  for (const key of queryKeys) {
    assert.equal(client.getQueryState(key)?.isInvalidated, true, `${JSON.stringify(key)} should be invalidated`);
  }
  client.clear();
});

test("editing, splitting, and deleting a catch also invalidate its cached detail", async () => {
  const client = new QueryClient();
  const key = ["/api/catches/catch-a"];
  client.setQueryData(key, { id: "catch-a" });

  await invalidateCatchDataQueries(client, "catch-a");

  assert.equal(client.getQueryState(key)?.isInvalidated, true);
  client.clear();
});
