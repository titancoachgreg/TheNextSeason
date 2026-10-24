import assert from "node:assert/strict";
import test from "node:test";

// Query observers disable interval timers in Node unless the runtime looks browser-like.
globalThis.window = {};
const { savedSpotCatchRefreshOptions } = await import("./catchQueryInvalidation.ts");
const { QueryClient, QueryObserver } = await import("@tanstack/react-query");

function waitForData(observer, predicate, message) {
  const current = observer.getCurrentResult();
  if (predicate(current.data)) return Promise.resolve(current.data);

  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      unsubscribe();
      reject(new Error(`Timed out waiting for ${message}`));
    }, 1_000);
    const unsubscribe = observer.subscribe(result => {
      if (!predicate(result.data)) return;
      clearTimeout(timeout);
      unsubscribe();
      resolve(result.data);
    });
  });
}

test("independent group query clients poll catch changes and recover after a temporary failure", async () => {
  const groupId = "group-a";
  const queryKey = ["/api/catches", { limit: 200 }, groupId];
  const clients = [new QueryClient(), new QueryClient()];
  let catches = [{ id: "linked-a", quantity: 1, savedLocationId: "spot-a" }];
  let networkUnavailable = false;
  let failedRequests = 0;
  const observers = clients.map(client => new QueryObserver(client, {
    queryKey,
    staleTime: Infinity,
    retry: false,
    queryFn: async () => {
      if (networkUnavailable) {
        failedRequests += 1;
        throw new Error("Temporary network interruption");
      }
      return structuredClone(catches);
    },
    ...savedSpotCatchRefreshOptions(20),
  }));
  const subscriptions = observers.map(observer => observer.subscribe(() => {}));

  try {
    for (const observer of observers) {
      await waitForData(observer, data => data?.length === 1, "initial catch data");
    }

    catches = [
      { id: "linked-a", quantity: 1, savedLocationId: "spot-a" },
      { id: "nearby-a", quantity: 2, savedLocationId: null },
    ];
    for (const observer of observers) {
      await waitForData(observer, data => data?.length === 2, "added linked and nearby catches");
    }

    catches = [
      { id: "linked-a", quantity: 3, savedLocationId: "spot-a" },
      { id: "nearby-a", quantity: 2, savedLocationId: null },
      { id: "split-a", quantity: 1, savedLocationId: "spot-a" },
    ];
    for (const observer of observers) {
      await waitForData(observer, data => data?.length === 3 && data[0]?.quantity === 3, "edited and split catches");
    }

    networkUnavailable = true;
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("Polling did not observe the temporary interruption")), 1_000);
      const check = setInterval(() => {
        if (failedRequests === 0) return;
        clearTimeout(timeout);
        clearInterval(check);
        resolve();
      }, 5);
    });

    catches = [
      { id: "nearby-a", quantity: 2, savedLocationId: null },
      { id: "split-a", quantity: 1, savedLocationId: "spot-a" },
    ];
    networkUnavailable = false;
    for (const observer of observers) {
      await waitForData(
        observer,
        data => data?.length === 2 && !data.some(item => item.id === "linked-a"),
        "deleted catch after reconnect",
      );
    }

    assert.deepEqual(observers.map(observer => observer.getCurrentResult().data), [
      catches,
      catches,
    ]);
    assert.ok(failedRequests > 0, "the test should exercise recovery after a failed request");
  } finally {
    subscriptions.forEach(unsubscribe => unsubscribe());
    observers.forEach(observer => observer.destroy());
    clients.forEach(client => client.clear());
    delete globalThis.window;
  }
});
