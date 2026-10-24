import assert from "node:assert/strict";
import test from "node:test";
import { QueryClient } from "@tanstack/react-query";
import {
  getGetCatchQueryKey,
  getGetCatchTimelineQueryKey,
  getGetSummaryQueryKey,
  getListCatchesQueryKey,
} from "@workspace/api-client-react";
import { createCatchMutationSuccessCallbacks } from "./catchMutationSuccessCallbacks.ts";

const catchId = "catch-a";
const refreshedQueryKeys = [
  [...getListCatchesQueryKey({ limit: 200 }), "group-a"],
  [...getListCatchesQueryKey({ limit: 200, offset: 200 }), "group-a"],
  getGetSummaryQueryKey({ savedLocationId: "spot-a" }),
  getGetCatchTimelineQueryKey({ savedLocationId: "spot-a" }),
];

async function assertSuccessfulMutationInvalidatesQueries(invoke, { refreshDetail }) {
  const client = new QueryClient();
  for (const key of refreshedQueryKeys) client.setQueryData(key, { stale: false });
  const detailKey = getGetCatchQueryKey(catchId);
  client.setQueryData(detailKey, { id: catchId });

  await invoke(createCatchMutationSuccessCallbacks(client));

  for (const key of refreshedQueryKeys) {
    assert.equal(client.getQueryState(key)?.isInvalidated, true, `${JSON.stringify(key)} should be invalidated`);
  }
  assert.equal(
    client.getQueryState(detailKey)?.isInvalidated,
    refreshDetail,
    "the affected catch detail should only be invalidated by edit, split, and delete",
  );
  client.clear();
}

test("successful catch creation refreshes lists, summary, and timeline", async () => {
  const result = { id: "new-catch" };
  let observedResult;
  await assertSuccessfulMutationInvalidatesQueries(
    async callbacks => callbacks.create(value => { observedResult = value; })(result),
    { refreshDetail: false },
  );
  assert.equal(observedResult, result);
});

test("successful catch edit refreshes lists, summary, timeline, and catch detail", async () => {
  let completed = false;
  await assertSuccessfulMutationInvalidatesQueries(
    async callbacks => callbacks.edit(catchId, () => { completed = true; })({ id: catchId }),
    { refreshDetail: true },
  );
  assert.equal(completed, true);
});

test("successful catch split refreshes lists, summary, timeline, and catch detail", async () => {
  const result = { splitCatches: [{ id: "split-catch" }], remainingQuantity: 1 };
  let observedResult;
  await assertSuccessfulMutationInvalidatesQueries(
    async callbacks => callbacks.split(catchId, value => { observedResult = value; })(result),
    { refreshDetail: true },
  );
  assert.equal(observedResult, result);
});

test("successful catch deletion refreshes lists, summary, timeline, and catch detail", async () => {
  let completed = false;
  await assertSuccessfulMutationInvalidatesQueries(
    async callbacks => callbacks.delete(catchId, () => { completed = true; })({ id: catchId }),
    { refreshDetail: true },
  );
  assert.equal(completed, true);
});
