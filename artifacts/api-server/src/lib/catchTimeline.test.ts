import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { after, before, test } from "node:test";
import express from "express";
import { eq, inArray, sql } from "drizzle-orm";
import {
  db, pool, fishingUsersTable as users, fishingGroupsTable as groups,
  fishingGroupMembersTable as members, fishingCatchesTable as catches, fishSpeciesTable as species,
} from "@workspace/db";
import statsRouter from "../routes/stats";
import accountRouter from "../routes/account";
import catchesRouter from "../routes/catches";
import { GetCatchTimelineResponse, GetSummaryResponse, ListCatchesResponse } from "@workspace/api-zod";
type CatchTimeline = ReturnType<typeof GetCatchTimelineResponse.parse>;

const owner = `user_test_${randomUUID()}`;
const angler = `user_test_${randomUUID()}`;
const outsider = `user_test_${randomUUID()}`;
const groupId = randomUUID();
const otherGroupId = randomUUID();
const speciesId = randomUUID();
const day = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
const previousDay = new Date(new Date(`${day}T00:00:00Z`).getTime() - 86_400_000).toISOString().slice(0, 10);
let server: ReturnType<ReturnType<typeof express>["listen"]>;
let base = "";

before(async () => {
  await db.insert(users).values([owner, angler, outsider].map(id => ({ id, displayName: "Synthetic timeline test", email: `${id}@example.com` })));
  await db.insert(groups).values([
    { id: groupId, ownerUserId: owner, name: "Timeline fixture", inviteCode: randomUUID() },
    { id: otherGroupId, ownerUserId: outsider, name: "Other timeline fixture", inviteCode: randomUUID() },
  ]);
  await db.insert(members).values([
    { groupId, userId: owner, role: "owner" }, { groupId, userId: angler, role: "member" },
    { groupId: otherGroupId, userId: outsider, role: "owner" },
  ]);
  await db.insert(species).values({ id: speciesId, name: "Timeline fixture", slug: `timeline-${speciesId}` });
  const boundary = await db.execute<{ instant: Date }>(sql`select (${day}::date::timestamp at time zone 'America/New_York') as instant`);
  const midnight = new Date(boundary.rows[0].instant).getTime();
  const olderMidday = await db.execute<{ instant: Date }>(sql`select ((${day}::date - 75) + time '12:30') at time zone 'America/New_York' as instant`);
  await db.insert(catches).values([
    { groupId, speciesId, anglerUserId: owner, createdByUserId: owner, caughtAt: new Date(midnight - 30 * 60_000), notes: "Blue lure after dark" },
    { groupId, speciesId, anglerUserId: owner, createdByUserId: owner, caughtAt: new Date(midnight + 30 * 60_000), notes: "Blue lure before sunrise" },
    { groupId, speciesId, anglerUserId: angler, createdByUserId: angler, caughtAt: new Date(midnight + 90 * 60_000) },
    { groupId, speciesId, anglerUserId: owner, createdByUserId: owner, caughtAt: new Date(olderMidday.rows[0].instant) },
    { groupId: otherGroupId, speciesId, anglerUserId: outsider, createdByUserId: outsider, caughtAt: new Date(midnight) },
  ]);
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    Object.assign(req, { auth: Object.assign(() => ({
      userId: req.get("x-test-user") ?? null, tokenType: "session_token",
    }), { [Symbol.for("@clerk/express.auth")]: true }) });
    next();
  });
  app.use(accountRouter);
  app.use(statsRouter);
  app.use(catchesRouter);
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  base = `http://127.0.0.1:${address.port}`;
});
after(async () => {
  if (server) await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  try {
    await db.delete(catches).where(inArray(catches.groupId, [groupId, otherGroupId]));
    await db.delete(members).where(inArray(members.groupId, [groupId, otherGroupId]));
    await db.delete(groups).where(inArray(groups.id, [groupId, otherGroupId]));
    await db.delete(users).where(inArray(users.id, [owner, angler, outsider]));
    await db.delete(species).where(eq(species.id, speciesId));
  } finally { await pool.end(); }
});
const headers = { "x-test-user": owner, "x-fishing-group-id": groupId };
async function timeline(query: string): Promise<CatchTimeline> {
  const response = await fetch(`${base}/stats/timeline?${query}`, { headers });
  assert.equal(response.status, 200, await response.clone().text());
  return GetCatchTimelineResponse.parse(await response.json());
}
async function summary(query: string) {
  const response = await fetch(`${base}/stats/summary?${query}`, { headers });
  assert.equal(response.status, 200, await response.clone().text());
  return GetSummaryResponse.parse(await response.json());
}
async function catchList(query: string) {
  const response = await fetch(`${base}/catches?${query}`, { headers });
  assert.equal(response.status, 200, await response.clone().text());
  return ListCatchesResponse.parse(await response.json());
}
const total = (data: CatchTimeline) => data.points.reduce((sum, point) => sum + point.count, 0);

test("group timeline counts every record, excludes other groups, and fills empty dates with zero", async () => {
  const data = await timeline("period=30d&timeZone=UTC");
  assert.equal(data.interval, "day");
  assert.equal(data.points.length, 30);
  assert.equal(total(data), 3);
  assert.ok(data.points.some(point => point.count === 0));
  assert.equal(total(await timeline("period=all&timeZone=UTC")), 4);
});
test("local-midnight bucketing follows the chosen time zone and angler filter", async () => {
  const local = await timeline(`period=30d&timeZone=America/New_York&anglerUserId=${owner}`);
  const utc = await timeline(`period=30d&timeZone=UTC&anglerUserId=${owner}`);
  assert.equal(total(local), 2);
  assert.equal(local.points.find(point => point.date === previousDay)?.count, 1);
  assert.equal(local.points.find(point => point.date === day)?.count, 1);
  assert.equal(utc.points.find(point => point.date === day)?.count, 2);
});
test("calendar date ranges return daily buckets and keep search filters aligned with catch history", async () => {
  const data = await timeline(`timeZone=America%2FNew_York&fromDate=${previousDay}&toDate=${day}&search=blue`);
  assert.equal(data.interval, "day");
  assert.equal(data.points.length, 2);
  assert.equal(data.points.find(point => point.date === previousDay)?.count, 1);
  assert.equal(data.points.find(point => point.date === day)?.count, 1);
  const saved = await fetch(`${base}/me/time-zone`, {
    method: "PATCH", headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify({ timeZone: "America/New_York" }),
  });
  assert.equal(saved.status, 204);
  const catchesOnDay = await catchList(`onDate=${day}&search=blue`);
  assert.equal(catchesOnDay.total, 1);
  assert.equal(catchesOnDay.catches.length, 1);
  assert.equal((await catchList("timeOfDay=night")).total, 3);
  assert.equal((await catchList("timeZone=America%2FNew_York&timeOfDay=night")).total, 3);
  assert.equal((await catchList("startTime=23%3A00&endTime=01%3A00")).total, 2);
  assert.equal((await catchList(`onDate=${day}&timeOfDay=night`)).total, 2);
  assert.equal((await fetch(`${base}/catches?startTime=23%3A00`, { headers })).status, 400);
  assert.equal((await fetch(`${base}/catches?startTime=09%3A00&endTime=09%3A00`, { headers })).status, 400);
  assert.equal((await fetch(`${base}/catches?timeOfDay=night&startTime=23%3A00&endTime=01%3A00`, { headers })).status, 400);
  assert.equal((await fetch(`${base}/catches?onDate=2026-02-30`, { headers })).status, 400);
  assert.equal((await fetch(`${base}/catches?onDate=${day}&from=${encodeURIComponent(new Date().toISOString())}`, { headers })).status, 400);
});
test("preset and custom stats time filters use local time and support overnight ranges", async () => {
  const night = await timeline("period=30d&timeZone=America%2FNew_York&timeOfDay=night");
  assert.equal(total(night), 3);
  const overnight = await timeline("period=30d&timeZone=America%2FNew_York&startTime=23%3A00&endTime=01%3A00");
  assert.equal(total(overnight), 2);
  assert.equal((await summary("timeZone=America%2FNew_York&timeOfDay=night")).totalCatches, 3);
  assert.equal((await summary("timeZone=America%2FNew_York&startTime=23%3A00&endTime=01%3A00")).totalCatches, 2);
  assert.equal((await summary("timeZone=America%2FNew_York&timeOfDay=midday")).totalCatches, 1);
  assert.equal((await fetch(`${base}/stats/summary?timeZone=America%2FNew_York&startTime=23%3A00`, { headers })).status, 400);
  assert.equal((await fetch(`${base}/stats/summary?timeZone=America%2FNew_York&startTime=09%3A00&endTime=09%3A00`, { headers })).status, 400);
  assert.equal((await fetch(`${base}/stats/timeline?timeZone=America%2FNew_York&timeOfDay=night&startTime=23%3A00&endTime=01%3A00`, { headers })).status, 400);
});
test("persists a validated time zone, respects manual choices, and uses it when no query override is supplied", async () => {
  const save = (body: object) => fetch(`${base}/me/time-zone`, {
    method: "PATCH", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  assert.equal((await save({ timeZone: "Mars/NotAZone" })).status, 400);
  assert.equal((await save({ timeZone: "America/New_York" })).status, 204);
  assert.equal((await save({ timeZone: "Pacific/Honolulu", onlyIfUnset: true })).status, 204);
  assert.equal((await timeline("period=30d")).timeZone, "America/New_York");
  assert.equal((await save({ timeZone: "Pacific/Honolulu" })).status, 204);
  assert.equal((await timeline("period=30d")).timeZone, "Pacific/Honolulu");
});
test("rejects invalid zones, invalid periods, nonmember angler filters and unauthorized groups", async () => {
  assert.equal((await fetch(`${base}/stats/timeline?timeZone=Invalid/Zone`, { headers })).status, 400);
  assert.equal((await fetch(`${base}/stats/timeline?period=invalid`, { headers })).status, 400);
  assert.equal((await fetch(`${base}/stats/timeline?anglerUserId=${outsider}`, { headers })).status, 400);
  assert.equal((await fetch(`${base}/stats/timeline`, { headers: { ...headers, "x-fishing-group-id": otherGroupId } })).status, 404);
  assert.equal((await fetch(`${base}/stats/timeline`)).status, 401);
});
