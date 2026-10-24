import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { after, before, mock, test } from "node:test";
import express from "express";
import { clerkClient } from "@clerk/express";
import { eq } from "drizzle-orm";
import {
  db, pool, fishingCatchesTable as catches, fishingGroupsTable as groups,
  fishingGroupMembersTable as members, fishingSavedLocationsTable as locations, fishSpeciesTable as species,
  fishingUsersTable as users,
} from "@workspace/db";
import catchRouter from "../routes/catches";
import statsRouter from "../routes/stats";
import { requireAuth } from "../middlewares/requireAuth";

const suffix = randomUUID();
const userId = `catch-quantity-${suffix}`;
const otherAnglerUserId = `catch-quantity-angler-${suffix}`;
const groupId = randomUUID();
const savedLocationId = randomUUID();
const speciesId = randomUUID();
const otherSpeciesId = randomUUID();
const email = `${userId}@example.com`;
let base: string;
let server: ReturnType<ReturnType<typeof express>["listen"]>;

before(async () => {
  mock.method(clerkClient.users, "getUser", async (id: string) => ({
    id, firstName: "Fish", lastName: "Counter", primaryEmailAddressId: "primary",
    emailAddresses: [{ id: "primary", emailAddress: email, verification: { status: "verified" } }],
  }));
  await db.insert(users).values([
    { id: userId, displayName: "Fish Counter", email },
    { id: otherAnglerUserId, displayName: "Second Angler", email: `${otherAnglerUserId}@example.com` },
  ]);
  await db.insert(groups).values({ id: groupId, ownerUserId: userId, name: "Catch count fixture", inviteCode: randomUUID() });
  await db.insert(members).values([
    { groupId, userId, role: "owner" },
    { groupId, userId: otherAnglerUserId, role: "member" },
  ]);
  await db.insert(locations).values({
    id: savedLocationId, groupId, name: "Saved spot fixture",
    latitude: 37.073, longitude: -79.604, createdByUserId: userId,
  });
  await db.insert(species).values([
    { id: speciesId, name: "Synthetic Bass", slug: `synthetic-bass-${suffix}` },
    { id: otherSpeciesId, name: "Synthetic Crappie", slug: `synthetic-crappie-${suffix}` },
  ]);

  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    Object.assign(req, { auth: Object.assign(
      () => ({ userId: req.get("x-test-user") ?? null, tokenType: "session_token" }),
      { [Symbol.for("@clerk/express.auth")]: true },
    ) });
    req.log = { warn() {} } as unknown as typeof req.log;
    next();
  });
  app.use(requireAuth, catchRouter, statsRouter);
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  base = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  if (server) await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  try {
    await db.delete(catches).where(eq(catches.groupId, groupId));
    await db.delete(locations).where(eq(locations.id, savedLocationId));
    await db.delete(members).where(eq(members.groupId, groupId));
    await db.delete(groups).where(eq(groups.id, groupId));
    await db.delete(species).where(eq(species.id, speciesId));
    await db.delete(species).where(eq(species.id, otherSpeciesId));
    await db.delete(users).where(eq(users.id, userId));
    await db.delete(users).where(eq(users.id, otherAnglerUserId));
  } finally {
    mock.restoreAll();
    await pool.end();
  }
});

function request(path: string, method = "GET", body?: object, actor = userId) {
  return fetch(`${base}${path}`, {
    method,
    headers: { "Content-Type": "application/json", "x-test-user": actor, "x-fishing-group-id": groupId },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

test("catch creation and editing reject malformed dates and accept timezone offsets", async () => {
  const common = { speciesId, anglerUserId: userId };
  const invalidValues = ["not-a-date", "2024-02-30T12:00:00Z", "2024-01-01T12:00:00"];

  for (const caughtAt of invalidValues) {
    const response = await request("/catches", "POST", { ...common, caughtAt });
    assert.equal(response.status, 400, `create should reject ${caughtAt}`);
    assert.match((await response.json() as { error: string }).error, /caughtAt.*RFC 3339/i);
  }

  const createdAt = "2025-07-02T23:45:00-04:00";
  const createResponse = await request("/catches", "POST", { ...common, caughtAt: createdAt });
  assert.equal(createResponse.status, 201, await createResponse.clone().text());
  const created = await createResponse.json() as { id: string; caughtAt: string };
  assert.equal(new Date(created.caughtAt).toISOString(), new Date(createdAt).toISOString());

  for (const caughtAt of invalidValues) {
    const response = await request(`/catches/${created.id}`, "PATCH", { caughtAt });
    assert.equal(response.status, 400, `update should reject ${caughtAt}`);
    assert.match((await response.json() as { error: string }).error, /caughtAt.*RFC 3339/i);
  }

  const updatedAt = "2025-07-03T08:15:00+02:30";
  const updateResponse = await request(`/catches/${created.id}`, "PATCH", { caughtAt: updatedAt });
  assert.equal(updateResponse.status, 200, await updateResponse.clone().text());
  const updated = await updateResponse.json() as { caughtAt: string };
  assert.equal(new Date(updated.caughtAt).toISOString(), new Date(updatedAt).toISOString());
  await db.delete(catches).where(eq(catches.id, created.id));
});

test("batch fish counts save once and count correctly through history and stats", async () => {
  const caughtAt = new Date().toISOString();
  const common = {
    speciesId, anglerUserId: userId, caughtAt,
    latitude: 37.073, longitude: -79.604,
    catchAndRelease: true,
  };
  const created = await request("/catches", "POST", { ...common, quantity: 5 });
  assert.equal(created.status, 201, await created.clone().text());
  const batch = await created.json() as { id: string; quantity: number; weightLb: number | null };
  assert.equal(batch.quantity, 5);
  assert.equal(batch.weightLb, null);

  for (const quantity of [0, 1.5, 1001]) {
    assert.equal((await request("/catches", "POST", { ...common, quantity })).status, 400);
  }
  assert.equal((await request("/catches", "POST", { ...common, quantity: 3, weightLb: 2 })).status, 400);
  const history = await (await request("/catches")).json() as { catches: Array<{ id: string; quantity: number }>; total: number };
  assert.equal(history.total, 1);
  assert.equal(history.catches.length, 1);
  assert.equal(history.catches[0].quantity, 5);
  const anglerFiltered = await (await request(`/catches?anglerUserId=${encodeURIComponent(userId)}`)).json() as { catches: Array<{ id: string }> };
  assert.deepEqual(anglerFiltered.catches.map(catchRecord => catchRecord.id), [batch.id]);

  const summary = await (await request("/stats/summary")).json() as { totalCatches: number; personalCatchCount: number };
  assert.equal(summary.totalCatches, 5);
  assert.equal(summary.personalCatchCount, 5);
  const timeline = await (await request("/stats/timeline?period=all&timeZone=UTC")).json() as { points: Array<{ count: number }> };
  assert.equal(timeline.points.reduce((sum, point) => sum + point.count, 0), 5);

  const single = await request("/catches", "POST", { ...common, weightLb: 2 });
  assert.equal(single.status, 201);
  const one = await single.json() as { quantity: number; id: string };
  assert.equal(one.quantity, 1);
  assert.equal((await request(`/catches/${one.id}`, "PATCH", { quantity: 2 })).status, 400);
  const convertedToSingle = await request(`/catches/${batch.id}`, "PATCH", { quantity: 1, weightLb: 3 });
  assert.equal(convertedToSingle.status, 200);
  const record = await convertedToSingle.json() as { quantity: number; weightLb: number | null };
  assert.equal(record.quantity, 1);
  assert.ok(record.weightLb != null);
  assert.ok(one.id);

  const batchQuantities = Array.from({ length: 205 }, (_, index) => index % 5 + 1);
  const currentTime = new Date();
  await db.insert(catches).values(batchQuantities.map((quantity, index) => ({
    groupId,
    speciesId: index < 120 ? speciesId : otherSpeciesId,
    quantity,
    anglerUserId: index < 150 ? userId : otherAnglerUserId,
    createdByUserId: userId,
    caughtAt: currentTime,
    latitude: 37.073,
    longitude: -79.604,
    savedLocationId: index < 40 ? savedLocationId : null,
  })));

  const allFish = 2 + batchQuantities.reduce((sum, quantity) => sum + quantity, 0);
  const ownerFish = 2 + batchQuantities.slice(0, 150).reduce((sum, quantity) => sum + quantity, 0);
  const bassFish = 2 + batchQuantities.slice(0, 120).reduce((sum, quantity) => sum + quantity, 0);
  const allCrappieFish = batchQuantities.slice(120).reduce((sum, quantity) => sum + quantity, 0);
  const ownerCrappieFish = batchQuantities.slice(120, 150).reduce((sum, quantity) => sum + quantity, 0);
  const limitedHistory = await (await request("/catches?limit=200")).json() as {
    catches: Array<{ id: string }>;
    total: number;
    totalFish: number;
  };
  assert.equal(limitedHistory.catches.length, 200);
  assert.equal(limitedHistory.total, 207);
  assert.equal(limitedHistory.totalFish, allFish);
  const olderHistory = await (await request("/catches?limit=200&offset=200")).json() as {
    catches: Array<{ id: string }>;
    total: number;
  };
  assert.equal(olderHistory.total, limitedHistory.total);
  assert.equal(olderHistory.catches.length, 7);
  assert.equal(
    new Set([...limitedHistory.catches, ...olderHistory.catches].map(catchRecord => catchRecord.id)).size,
    207,
    "catch pages should not overlap when multiple logs share a catch time",
  );

  const bassHistory = await (await request(`/catches?speciesId=${speciesId}&limit=200`)).json() as {
    total: number;
    totalFish: number;
  };
  assert.equal(bassHistory.total, 122);
  assert.equal(bassHistory.totalFish, bassFish);
  const searchedBassHistory = await (await request(`/catches?search=${encodeURIComponent("synthetic bass")}&limit=200`)).json() as {
    total: number;
    totalFish: number;
  };
  assert.equal(searchedBassHistory.total, bassHistory.total);
  assert.equal(searchedBassHistory.totalFish, bassFish);
  const noSearchMatches = await (await request(`/catches?search=${encodeURIComponent("not in this fixture")}`)).json() as {
    catches: Array<{ id: string }>;
    total: number;
    totalFish: number;
  };
  assert.deepEqual(noSearchMatches.catches, []);
  assert.equal(noSearchMatches.total, 0);
  assert.equal(noSearchMatches.totalFish, 0);

  const ownerHistory = await (await request(`/catches?anglerUserId=${encodeURIComponent(userId)}&limit=200`)).json() as {
    total: number;
    totalFish: number;
  };
  assert.equal(ownerHistory.total, 152);
  assert.equal(ownerHistory.totalFish, ownerFish);

  const savedSpotFish = batchQuantities.slice(0, 40).reduce((sum, quantity) => sum + quantity, 0);
  const spotHistory = await (await request(`/catches?savedLocationId=${savedLocationId}&limit=200`)).json() as {
    total: number; totalFish: number;
  };
  assert.equal(spotHistory.total, 40);
  assert.equal(spotHistory.totalFish, savedSpotFish);
  const spotSummary = await (await request(`/stats/summary?savedLocationId=${savedLocationId}`)).json() as {
    totalCatches: number; personalCatchCount: number;
  };
  assert.equal(spotSummary.totalCatches, savedSpotFish);
  assert.equal(spotSummary.personalCatchCount, savedSpotFish);
  const speciesSummary = await (await request(`/stats/summary?speciesId=${speciesId}`)).json() as {
    totalCatches: number; speciesCount: number; personalCatchCount: number;
  };
  assert.equal(speciesSummary.totalCatches, bassFish);
  assert.equal(speciesSummary.speciesCount, 1);
  assert.equal(speciesSummary.personalCatchCount, bassFish);
  const combinedFiltersSummary = await (await request(`/stats/summary?anglerUserId=${encodeURIComponent(userId)}&speciesId=${speciesId}&savedLocationId=${savedLocationId}`)).json() as {
    totalCatches: number; personalCatchCount: number;
  };
  assert.equal(combinedFiltersSummary.totalCatches, savedSpotFish);
  assert.equal(combinedFiltersSummary.personalCatchCount, savedSpotFish);
  const spotTimeline = await (await request(`/stats/timeline?period=all&timeZone=UTC&savedLocationId=${savedLocationId}`)).json() as {
    points: Array<{ count: number }>;
  };
  assert.equal(spotTimeline.points.reduce((sum, point) => sum + point.count, 0), savedSpotFish);
  const speciesTimeline = await (await request(`/stats/timeline?period=all&timeZone=UTC&speciesId=${speciesId}`)).json() as {
    points: Array<{ count: number }>;
  };
  assert.equal(speciesTimeline.points.reduce((sum, point) => sum + point.count, 0), bassFish);
  const anglerAndSpotSummary = await (await request(`/stats/summary?anglerUserId=${encodeURIComponent(otherAnglerUserId)}&savedLocationId=${savedLocationId}`)).json() as {
    totalCatches: number;
  };
  assert.equal(anglerAndSpotSummary.totalCatches, 0);

  const fullSummary = await (await request(`/stats/summary?anglerUserId=${encodeURIComponent(userId)}`)).json() as {
    totalCatches: number;
    speciesTotals: Array<{ speciesId: string; count: number }>;
  };
  assert.equal(fullSummary.totalCatches, ownerFish);
  assert.deepEqual(
    Object.fromEntries(fullSummary.speciesTotals.map(total => [total.speciesId, total.count])),
    { [speciesId]: bassFish, [otherSpeciesId]: ownerCrappieFish },
  );

  const groupSummary = await (await request("/stats/summary")).json() as {
    totalCatches: number;
    speciesTotals: Array<{ speciesId: string; count: number }>;
  };
  assert.equal(groupSummary.totalCatches, allFish);
  assert.deepEqual(
    Object.fromEntries(groupSummary.speciesTotals.map(total => [total.speciesId, total.count])),
    { [speciesId]: bassFish, [otherSpeciesId]: allCrappieFish },
  );

  const splitBatchResponse = await request("/catches", "POST", {
    ...common, quantity: 4, baitOrLure: "spinner", notes: "Under the bridge",
  });
  assert.equal(splitBatchResponse.status, 201);
  const splitBatch = await splitBatchResponse.json() as { id: string; quantity: number };
  assert.equal((await request(`/catches/${splitBatch.id}/split`, "POST", { fish: [{}] }, otherAnglerUserId)).status, 403);
  assert.equal((await request(`/catches/${splitBatch.id}/split`, "POST", { fish: [{}, {}, {}, {}, {}] })).status, 400);

  const beforeSplitHistory = await (await request("/catches?limit=200")).json() as { totalFish: number; total: number };
  const partialSplitResponse = await request(`/catches/${splitBatch.id}/split`, "POST", {
    fish: [{ weightLb: 1.5, lengthIn: 14 }, { lengthIn: 13, girthIn: 8 }],
  });
  assert.equal(partialSplitResponse.status, 200, await partialSplitResponse.clone().text());
  const partialSplit = await partialSplitResponse.json() as {
    splitCatches: Array<{ id: string; quantity: number; weightLb: number | null; lengthIn: number | null;
      girthIn: number | null; latitude: number | null; longitude: number | null; baitOrLure: string | null; notes: string | null }>;
    remainingQuantity: number;
  };
  assert.equal(partialSplit.remainingQuantity, 2);
  assert.equal(partialSplit.splitCatches.length, 2);
  assert.deepEqual(partialSplit.splitCatches.map(row => row.quantity), [1, 1]);
  assert.equal(partialSplit.splitCatches[0].weightLb, 1.5);
  assert.equal(partialSplit.splitCatches[0].lengthIn, 14);
  assert.equal(partialSplit.splitCatches[1].weightLb, null);
  assert.equal(partialSplit.splitCatches[1].lengthIn, 13);
  for (const fish of partialSplit.splitCatches) {
    assert.equal(fish.latitude, common.latitude);
    assert.equal(fish.longitude, common.longitude);
    assert.equal(fish.baitOrLure, "spinner");
    assert.equal(fish.notes, "Under the bridge");
  }
  const afterPartialHistory = await (await request("/catches?limit=200")).json() as { totalFish: number; total: number };
  assert.equal(afterPartialHistory.totalFish, beforeSplitHistory.totalFish);
  assert.equal(afterPartialHistory.total, beforeSplitHistory.total + 2);
  const remainingBatchResponse = await request(`/catches/${splitBatch.id}`);
  assert.equal(remainingBatchResponse.status, 200);
  assert.equal((await remainingBatchResponse.json() as { quantity: number }).quantity, 2);

  const fullSplitResponse = await request(`/catches/${splitBatch.id}/split`, "POST", {
    fish: [{}, { weightLb: 2 }],
  });
  assert.equal(fullSplitResponse.status, 200, await fullSplitResponse.clone().text());
  const fullSplit = await fullSplitResponse.json() as { remainingQuantity: number; splitCatches: Array<{ quantity: number }> };
  assert.equal(fullSplit.remainingQuantity, 0);
  assert.deepEqual(fullSplit.splitCatches.map(row => row.quantity), [1, 1]);
  assert.equal((await request(`/catches/${splitBatch.id}`)).status, 404);
  const afterFullSplitHistory = await (await request("/catches?limit=200")).json() as { totalFish: number; total: number };
  assert.equal(afterFullSplitHistory.totalFish, beforeSplitHistory.totalFish);
  assert.equal(afterFullSplitHistory.total, beforeSplitHistory.total + 3);
  const splitSummary = await (await request("/stats/summary")).json() as { totalCatches: number };
  assert.equal(splitSummary.totalCatches, beforeSplitHistory.totalFish);
  const splitTimeline = await (await request("/stats/timeline?period=all&timeZone=UTC")).json() as { points: Array<{ count: number }> };
  assert.equal(splitTimeline.points.reduce((sum, point) => sum + point.count, 0), beforeSplitHistory.totalFish);

  const concurrentBatchResponse = await request("/catches", "POST", { ...common, quantity: 3 });
  assert.equal(concurrentBatchResponse.status, 201);
  const concurrentBatch = await concurrentBatchResponse.json() as { id: string };
  const beforeConcurrentSplit = (await (await request("/catches?limit=200")).json() as { totalFish: number }).totalFish;
  const competingSplits = await Promise.all([
    request(`/catches/${concurrentBatch.id}/split`, "POST", { fish: [{}, {}] }),
    request(`/catches/${concurrentBatch.id}/split`, "POST", { fish: [{}, {}] }),
  ]);
  assert.deepEqual(competingSplits.map(response => response.status).sort(), [200, 400]);
  const afterConcurrentSplit = await (await request("/catches?limit=200")).json() as { totalFish: number };
  assert.equal(afterConcurrentSplit.totalFish, beforeConcurrentSplit);
  assert.equal((await request(`/catches/${concurrentBatch.id}`)).status, 200);
  assert.equal((await (await request(`/catches/${concurrentBatch.id}`)).json() as { quantity: number }).quantity, 1);
});

test("date-filtered history totals match catches on the inclusive range boundaries", async () => {
  await db.insert(catches).values([
    {
      groupId, speciesId, quantity: 2, anglerUserId: userId, createdByUserId: userId,
      caughtAt: new Date("2001-05-02T23:59:59.999Z"),
    },
    {
      groupId, speciesId, quantity: 3, anglerUserId: userId, createdByUserId: userId,
      caughtAt: new Date("2001-05-03T00:00:00.000Z"),
    },
    {
      groupId, speciesId, quantity: 5, anglerUserId: userId, createdByUserId: userId,
      caughtAt: new Date("2001-05-05T23:59:59.999Z"),
    },
    {
      groupId, speciesId, quantity: 7, anglerUserId: userId, createdByUserId: userId,
      caughtAt: new Date("2001-05-06T00:00:00.000Z"),
    },
  ]);

  const matchingResponse = await request(
    "/catches?from=2001-05-03T00%3A00%3A00.000Z&to=2001-05-05T23%3A59%3A59.999Z",
  );
  assert.equal(matchingResponse.status, 200, await matchingResponse.clone().text());
  const matchingHistory = await matchingResponse.json() as {
    catches: Array<{ caughtAt: string; quantity: number }>;
    total: number;
    totalFish: number;
  };
  assert.deepEqual(
    matchingHistory.catches.map(record => record.caughtAt).sort(),
    ["2001-05-03T00:00:00.000Z", "2001-05-05T23:59:59.999Z"],
  );
  assert.equal(matchingHistory.catches.reduce((sum, record) => sum + record.quantity, 0), 8);
  assert.equal(matchingHistory.total, 2);
  assert.equal(matchingHistory.totalFish, 8);

  const offsetBounds = new URLSearchParams({
    from: "2001-05-03T02:00:00+02:00",
    to: "2001-05-06T01:59:59.999+02:00",
  });
  const offsetResponse = await request(`/catches?${offsetBounds}`);
  assert.equal(offsetResponse.status, 200, await offsetResponse.clone().text());
  const offsetHistory = await offsetResponse.json() as { total: number; totalFish: number };
  assert.equal(offsetHistory.total, 2);
  assert.equal(offsetHistory.totalFish, 8);

  const emptyHistory = await (await request(
    "/catches?from=2001-05-04T00%3A00%3A00.000Z&to=2001-05-04T23%3A59%3A59.999Z",
  )).json() as {
    catches: Array<unknown>;
    total: number;
    totalFish: number;
  };
  assert.equal(emptyHistory.catches.length, 0);
  assert.equal(emptyHistory.total, 0);
  assert.equal(emptyHistory.totalFish, 0);
});

test("combined date, species, angler, and saved-spot filters keep complete totals on small pages", async () => {
  const from = "2002-06-01T00:00:00.000Z";
  const to = "2002-06-30T23:59:59.999Z";
  const caughtAt = (day: number) => new Date(`2002-06-${String(day).padStart(2, "0")}T12:00:00.000Z`);
  await db.insert(catches).values([
    { groupId, speciesId, quantity: 2, anglerUserId: userId, createdByUserId: userId, caughtAt: caughtAt(1), savedLocationId },
    { groupId, speciesId, quantity: 4, anglerUserId: userId, createdByUserId: userId, caughtAt: caughtAt(10), savedLocationId },
    { groupId, speciesId, quantity: 6, anglerUserId: userId, createdByUserId: userId, caughtAt: caughtAt(20), savedLocationId },
    { groupId, speciesId, quantity: 50, anglerUserId: userId, createdByUserId: userId, caughtAt: new Date("2002-05-31T23:59:59.999Z"), savedLocationId },
    { groupId, speciesId, quantity: 50, anglerUserId: userId, createdByUserId: userId, caughtAt: new Date("2002-07-01T00:00:00.000Z"), savedLocationId },
    { groupId, speciesId: otherSpeciesId, quantity: 50, anglerUserId: userId, createdByUserId: userId, caughtAt: caughtAt(15), savedLocationId },
    { groupId, speciesId, quantity: 50, anglerUserId: otherAnglerUserId, createdByUserId: userId, caughtAt: caughtAt(15), savedLocationId },
    { groupId, speciesId, quantity: 50, anglerUserId: userId, createdByUserId: userId, caughtAt: caughtAt(15), savedLocationId: null },
  ]);

  const filters = new URLSearchParams({
    from,
    to,
    speciesId,
    anglerUserId: userId,
    savedLocationId,
  });
  const fullResponse = await request(`/catches?${filters}`);
  assert.equal(fullResponse.status, 200, await fullResponse.clone().text());
  const fullHistory = await fullResponse.json() as {
    catches: Array<{ caughtAt: string; quantity: number; speciesId: string; anglerUserId: string; savedLocationId: string | null }>;
    total: number;
    totalFish: number;
  };
  assert.equal(fullHistory.catches.length, 3);
  assert.equal(fullHistory.catches.reduce((sum, record) => sum + record.quantity, 0), 12);
  assert.equal(fullHistory.total, 3);
  assert.equal(fullHistory.totalFish, 12);
  assert.ok(fullHistory.catches.every(record =>
    record.caughtAt >= from &&
    record.caughtAt <= to &&
    record.speciesId === speciesId &&
    record.anglerUserId === userId &&
    record.savedLocationId === savedLocationId,
  ));

  filters.set("limit", "1");
  const limitedResponse = await request(`/catches?${filters}`);
  assert.equal(limitedResponse.status, 200, await limitedResponse.clone().text());
  const limitedHistory = await limitedResponse.json() as {
    catches: Array<{ quantity: number }>;
    total: number;
    totalFish: number;
  };
  assert.equal(limitedHistory.catches.length, 1);
  assert.equal(limitedHistory.catches[0].quantity, 6);
  assert.equal(limitedHistory.total, 3);
  assert.equal(limitedHistory.totalFish, 12);
});

test("catch history rejects malformed and impossible timestamp bounds", async () => {
  const invalidValues = [
    "not-a-date",
    "2024-02-30T12:00:00Z",
    "2023-02-29T12:00:00Z",
    "2024-13-01T12:00:00Z",
    "2024-01-01T25:00:00Z",
    "2024-01-01T12:00:00+24:00",
    "2024-01-01T12:00:00+02:60",
    "2024-01-01T12:00:00",
    "2024-01-01",
    "2024-01-01 12:00:00Z",
  ];

  for (const field of ["from", "to"] as const) {
    for (const value of invalidValues) {
      const response = await request(`/catches?${new URLSearchParams({ [field]: value })}`);
      assert.equal(response.status, 400, `${field}=${value} should be rejected`);
      const body = await response.json() as { error: string };
      assert.match(body.error, new RegExp(`'${field}'`));
      assert.match(body.error, /RFC 3339/i);
    }
  }
});
