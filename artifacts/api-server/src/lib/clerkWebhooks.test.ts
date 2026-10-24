import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { once } from "node:events";
import { after, before, mock, test } from "node:test";
import express from "express";
import { clerkClient } from "@clerk/express";
import { eq, inArray } from "drizzle-orm";
import {
  db, pool, fishingUsersTable as users, fishingGroupsTable as groups,
  fishingGroupMembersTable as members, fishingAccountDeletionsTable as jobs,
  fishingCatchesTable as catches, fishingTripsTable as trips,
  fishingSavedLocationsTable as spots, fishingGroupInvitationsTable as invitations,
  fishingInvitationDeliveriesTable as deliveries, fishSpeciesTable as species,
} from "@workspace/db";
import { createClerkWebhooksRouter } from "../routes/clerkWebhooks";
import { processAccountDeletions, requestAccountDeletion } from "./accountDeletion";
import { ObjectStorageService, objectStorageClient } from "./objectStorage";
import { logger } from "./logger";
import workspaceRouter from "../routes/workspace";

// All identities, database fixtures and signing bytes are synthetic. Neither a
// real Clerk identity nor an App Storage object is ever touched by this suite.
const target = `user_test_${randomUUID()}`;
const admin = `user_test_${randomUUID()}`;
const member = `user_test_${randomUUID()}`;
const unknown = `user_test_${randomUUID()}`;
const internal = `user_test_${randomUUID()}`;
const groupIds = [randomUUID(), randomUUID(), randomUUID()];
const inviteCodes = groupIds.map(id => id.replaceAll("-", "").slice(0, 10).toUpperCase());
const speciesId = randomUUID();
const tripId = randomUUID();
const survivorId = randomUUID();
const ownedPhoto = `/objects/uploads/${groupIds[0]}/${target}/${randomUUID()}`;
const loosePhoto = `/objects/uploads/${groupIds[0]}/${target}/${randomUUID()}`;
const secret = `whsec_${Buffer.from("synthetic webhook test signing bytes only").toString("base64")}`;
const deletedPhotos: string[] = [];
let secretAvailable = true;
let storageFails = true;
let base: string;
let server: ReturnType<ReturnType<typeof express>["listen"]>;

function payload(id = target, type = "user.deleted") {
  // Whitespace is deliberate: signature verification must not reserialize JSON.
  return JSON.stringify({ type, object: "event", data: { id, deleted: true } }, null, 2);
}
function signedHeaders(body: string, timestamp = Math.floor(Date.now() / 1000), id = `msg_${randomUUID()}`) {
  const signature = createHmac("sha256", Buffer.from(secret.slice(6), "base64"))
    .update(`${id}.${timestamp}.${body}`).digest("base64");
  return { "Content-Type": "application/json", "svix-id": id, "svix-timestamp": String(timestamp), "svix-signature": `v1,${signature}` };
}
const send = (body = payload(), headers = signedHeaders(body)) =>
  fetch(`${base}/api/webhooks/clerk`, { method: "POST", headers, body });

before(async () => {
  mock.method(clerkClient.users, "deleteUser", async () => { assert.fail("Externally deleted identities must not be deleted again"); });
  mock.method(clerkClient.users, "getUser", async (id: string) => {
    assert.equal(id, member);
    return { id, firstName: "Synthetic", emailAddresses: [], imageUrl: null };
  });
  mock.method(ObjectStorageService.prototype, "getPrivateObjectDir", () => "/test-bucket/private");
  mock.method(objectStorageClient, "bucket", () => ({
    getFiles: async () => {
      if (storageFails) throw new Error("Synthetic storage outage");
      return [[ownedPhoto, loosePhoto].filter(path => !deletedPhotos.includes(path))
        .map(path => ({ name: `private/${path.slice("/objects/".length)}` }))];
    },
  }));
  mock.method(ObjectStorageService.prototype, "deleteObjectEntityFile", async (path: string) => {
    assert.ok([ownedPhoto, loosePhoto].includes(path));
    if (storageFails) throw new Error("Synthetic storage outage");
    deletedPhotos.push(path);
  });
  await db.insert(users).values([target, admin, member, internal].map(id => ({
    id, email: `${id}@example.com`, displayName: "Synthetic webhook fixture",
  })));
  await db.insert(groups).values(groupIds.map((id, index) => ({
    id, ownerUserId: target, name: `Synthetic webhook group ${index}`, inviteCode: inviteCodes[index],
  })));
  await db.insert(members).values([
    ...groupIds.map(groupId => ({ groupId, userId: target, role: "owner" as const })),
    { groupId: groupIds[0], userId: admin, role: "admin", joinedAt: new Date("2026-02-01") },
    { groupId: groupIds[0], userId: member, role: "member", joinedAt: new Date("2026-01-01") },
    { groupId: groupIds[1], userId: member, role: "member" },
  ]);
  await db.insert(species).values({ id: speciesId, name: "Webhook fixture", slug: `webhook-${speciesId}` });
  await db.insert(trips).values({ id: tripId, groupId: groupIds[0], createdByUserId: target, name: "Synthetic trip", startAt: new Date() });
  await db.insert(catches).values([
    { groupId: groupIds[0], speciesId, anglerUserId: target, createdByUserId: member, caughtAt: new Date(), photoPath: ownedPhoto },
    { groupId: groupIds[0], speciesId, anglerUserId: member, createdByUserId: target, caughtAt: new Date() },
    { id: survivorId, groupId: groupIds[0], speciesId, anglerUserId: member, createdByUserId: member, tripId, caughtAt: new Date(), photoPath: ownedPhoto },
  ]);
  await db.insert(spots).values({ groupId: groupIds[0], createdByUserId: target, name: "Synthetic spot", latitude: 37, longitude: -79 });
  await db.insert(invitations).values(groupIds.map(groupId => ({
    groupId, email: `${member}@example.com`, invitedByUserId: target, tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 60_000),
  })));
  await db.insert(deliveries).values({ groupId: groupIds[0], email: `${target}@example.com` });
  const app = express();
  app.use((req, _res, next) => { req.log = logger; next(); });
  app.use("/api", createClerkWebhooksRouter(() => secretAvailable ? secret : undefined));
  app.use(express.json()); // Must come AFTER the webhook router.
  app.use((req, _res, next) => {
    Object.assign(req, { auth: Object.assign(() => ({ userId: member, tokenType: "session_token", sessionClaims: {} }), { [Symbol.for("@clerk/express.auth")]: true }) });
    next();
  });
  app.use("/api", workspaceRouter);
  app.use((_error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(500).json({ error: "Synthetic transaction failed" });
  });
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  base = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  if (server) await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  try {
    await db.delete(catches).where(inArray(catches.groupId, groupIds));
    await db.delete(trips).where(inArray(trips.groupId, groupIds));
    await db.delete(spots).where(inArray(spots.groupId, groupIds));
    await db.delete(invitations).where(inArray(invitations.groupId, groupIds));
    await db.delete(deliveries).where(inArray(deliveries.groupId, groupIds));
    await db.delete(members).where(inArray(members.groupId, groupIds));
    await db.delete(groups).where(inArray(groups.id, groupIds));
    await db.delete(users).where(inArray(users.id, [target, admin, member, internal, unknown]));
    await db.delete(jobs).where(inArray(jobs.userId, [target, internal, unknown]));
    await db.delete(species).where(eq(species.id, speciesId));
  } finally {
    mock.restoreAll();
    await pool.end();
  }
});

test("fails closed without configuration; unsigned, forged, stale, future and tampered events do not change data", async () => {
  secretAvailable = false;
  assert.equal((await send()).status, 503);
  secretAvailable = true;
  assert.equal((await send(payload(), { "Content-Type": "application/json" } as ReturnType<typeof signedHeaders>)).status, 400);
  assert.equal((await send(payload(), { ...signedHeaders(payload()), "svix-signature": "v1,forged" })).status, 400);
  assert.equal((await send(payload(), signedHeaders(payload(), Math.floor(Date.now() / 1000) - 600))).status, 400);
  assert.equal((await send(payload(), signedHeaders(payload(), Math.floor(Date.now() / 1000) + 600))).status, 400);
  assert.equal((await send(payload(unknown), signedHeaders(payload()))).status, 400);
  assert.equal((await send("not json", signedHeaders("not json"))).status, 400);
  assert.equal((await send(payload(target, "user.updated"))).status, 204);
  assert.equal((await send(JSON.stringify({ type: "user.deleted", data: { id: target } }))).status, 400);
  assert.equal((await send(JSON.stringify({ type: "user.deleted", data: null }))).status, 400);
  assert.equal((await send("null")).status, 400);
  assert.equal((await send(JSON.stringify({ type: "user.deleted", data: { id: target, deleted: "true" } }))).status, 400);
  assert.equal((await send(payload("../invalid"))).status, 400);
  const oversized = " ".repeat(256 * 1024 + 1);
  assert.equal((await send(oversized)).status, 413);
  assert.equal((await db.select().from(users).where(eq(users.id, target))).length, 1);
  assert.equal((await db.select().from(jobs).where(eq(jobs.userId, target))).length, 0);
  assert.equal((await db.select().from(catches).where(inArray(catches.groupId, groupIds))).length, 3);
});

test("transaction failures are retriable, not acknowledged as successful", async () => {
  const failure = mock.method(db, "transaction", async () => { throw new Error("Synthetic database outage"); });
  try { assert.equal((await send()).status, 500); }
  finally { failure.mock.restore(); }
  assert.equal((await db.select().from(users).where(eq(users.id, target))).length, 1);
});

test("signed deletion removes personal records and preserves groups with deterministic ownership recovery", async () => {
  const body = payload();
  const headers = signedHeaders(body);
  const results = await Promise.all([send(body, headers), send(body, headers), send(body)]);
  assert.deepEqual(results.map(result => result.status), [204, 204, 204]);
  assert.equal((await db.select().from(users).where(eq(users.id, target))).length, 0);
  assert.equal((await db.select().from(members).where(eq(members.userId, target))).length, 0);
  const retained = await db.select().from(groups).where(inArray(groups.id, groupIds));
  assert.equal(retained.length, 3);
  assert.equal(retained.find(group => group.id === groupIds[0])?.ownerUserId, admin);
  assert.equal(retained.find(group => group.id === groupIds[1])?.ownerUserId, member);
  assert.equal(retained.find(group => group.id === groupIds[2])?.ownerUserId, null);
  const survivors = await db.select().from(members).where(inArray(members.groupId, groupIds));
  assert.equal(survivors.filter(row => row.role === "owner").length, 2);
  const remaining = await db.select().from(catches).where(inArray(catches.groupId, groupIds));
  assert.deepEqual(remaining.map(row => row.id), [survivorId]);
  assert.equal(remaining[0].tripId, null);
  assert.equal((await db.select().from(trips).where(eq(trips.id, tripId))).length, 0);
  assert.equal((await db.select().from(spots).where(inArray(spots.groupId, groupIds))).length, 0);
  assert.equal((await db.select().from(invitations).where(inArray(invitations.groupId, groupIds))).length, 0);
  assert.equal((await db.select().from(deliveries).where(inArray(deliveries.groupId, groupIds))).length, 0);
  const [job] = await db.select().from(jobs).where(eq(jobs.userId, target));
  assert.ok(job.identityDeletedAt);
  assert.equal(job.completedAt, null);
  assert.deepEqual(job.photoPaths, [ownedPhoto]);
  assert.deepEqual(deletedPhotos, []);
  const join = await fetch(`${base}/api/groups/join`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ inviteCode: inviteCodes[2] }),
  });
  assert.equal(join.status, 404);
});

test("existing queue retries photo cleanup without calling Clerk and waits for late uploads", async () => {
  await processAccountDeletions(target);
  let [job] = await db.select().from(jobs).where(eq(jobs.userId, target));
  assert.equal(job.completedAt, null);
  assert.ok(job.photoPaths.includes(ownedPhoto));
  storageFails = false;
  await db.update(jobs).set({ nextAttemptAt: new Date(0) }).where(eq(jobs.userId, target));
  await processAccountDeletions(target);
  [job] = await db.select().from(jobs).where(eq(jobs.userId, target));
  assert.equal(job.completedAt, null); // Still inside the signed PUT window.
  assert.deepEqual(new Set(deletedPhotos), new Set([ownedPhoto, loosePhoto]));
  const [survivor] = await db.select().from(catches).where(eq(catches.id, survivorId));
  assert.equal(survivor.photoPath, null);
  await db.update(jobs).set({ requestedAt: new Date(Date.now() - 20 * 60_000), nextAttemptAt: new Date(0) }).where(eq(jobs.userId, target));
  await processAccountDeletions(target);
  [job] = await db.select().from(jobs).where(eq(jobs.userId, target));
  assert.ok(job.completedAt);
  const completedAt = job.completedAt.toISOString();
  assert.equal((await send()).status, 204);
  [job] = await db.select().from(jobs).where(eq(jobs.userId, target));
  assert.equal(job.completedAt?.toISOString(), completedAt);
  assert.equal(deletedPhotos.length, 2);
});

test("unknown accounts still queue upload scans, and in-app deletion callbacks reuse their existing job", async () => {
  assert.equal((await send(payload(unknown))).status, 204);
  assert.equal((await db.select().from(jobs).where(eq(jobs.userId, unknown))).length, 1);
  await requestAccountDeletion(internal, []);
  const [before] = await db.select().from(jobs).where(eq(jobs.userId, internal));
  assert.equal(before.identityDeletedAt, null);
  assert.equal((await send(payload(internal))).status, 204);
  assert.equal((await send(payload(internal))).status, 204);
  const [updated] = await db.select().from(jobs).where(eq(jobs.userId, internal));
  assert.ok(updated.identityDeletedAt);
  assert.equal(updated.requestedAt.toISOString(), before.requestedAt.toISOString());
});
