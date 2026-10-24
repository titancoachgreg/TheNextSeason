import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { after, before, mock, test } from "node:test";
import express from "express";
import { clerkClient } from "@clerk/express";
import { eq, inArray } from "drizzle-orm";
import {
  db, pool, fishingAccountDeletionsTable as jobs, fishingUsersTable as users,
  fishingGroupsTable as groups, fishingGroupMembersTable as members,
  fishingCatchesTable as catches, fishingTripsTable as trips,
  fishingSavedLocationsTable as spots, fishingGroupInvitationsTable as invitations,
  fishingInvitationDeliveriesTable as deliveries, fishSpeciesTable as species,
} from "@workspace/db";
import router from "../routes/account";
import { requireAuth } from "../middlewares/requireAuth";
import { ensureFishingUser } from "./fishingContext";
import { isOwnedUpload, processAccountDeletions } from "./accountDeletion";
import { ObjectStorageService, objectStorageClient } from "./objectStorage";

const owner = `user_test_${randomUUID()}`;
const actor = `user_test_${randomUUID()}`;
const other = `user_test_${randomUUID()}`;
const groupId = randomUUID();
const tripId = randomUUID();
const speciesId = randomUUID();
const personalCatch = randomUUID();
const recordedCatch = randomUUID();
const survivingCatch = randomUUID();
const ownedPhoto = `/objects/uploads/${groupId}/${actor}/${randomUUID()}`;
const loosePhoto = `/objects/uploads/${groupId}/${actor}/${randomUUID()}`;
const recipient = `${actor}@example.com`;
const deletedPhotos: string[] = [];
const deletedIdentities: string[] = [];
let providerFails = true;
let server: ReturnType<ReturnType<typeof express>["listen"]>;
let base = "";

before(async () => {
  // These fixtures are unique. No real Clerk identities, storage objects or
  // user records are deleted; providers are mocked in this process only.
  mock.method(clerkClient.users, "getUser", async (id: string) => ({
    id, firstName: "Synthetic", lastName: "Account", imageUrl: null,
    primaryEmailAddressId: "primary",
    emailAddresses: [{ id: "primary", emailAddress: `${id}@example.com`, verification: { status: "verified" } }],
  }));
  mock.method(clerkClient.users, "deleteUser", async (id: string) => {
    assert.equal(id, actor);
    if (providerFails) throw Object.assign(new Error("Test provider unavailable"), { status: 503 });
    deletedIdentities.push(id);
    return { id, deleted: true };
  });
  mock.method(ObjectStorageService.prototype, "getPrivateObjectDir", () => "/test-bucket/private");
  mock.method(objectStorageClient, "bucket", () => ({
    getFiles: async () => {
      if (providerFails) throw new Error("Test storage unavailable");
      return [[...new Set([ownedPhoto, loosePhoto])].filter(path => !deletedPhotos.includes(path)).map(path => ({ name: `private/${path.slice("/objects/".length)}` }))];
    },
  }));
  mock.method(ObjectStorageService.prototype, "deleteObjectEntityFile", async (path: string) => {
    assert.ok(path === ownedPhoto || path === loosePhoto);
    if (providerFails) throw new Error("Test storage unavailable");
    deletedPhotos.push(path);
  });
  await db.insert(users).values([owner, actor, other].map(id => ({ id, email: `${id}@example.com`, displayName: "Synthetic deletion test" })));
  await db.insert(groups).values({ id: groupId, ownerUserId: owner, name: "Synthetic account deletion test", inviteCode: randomUUID() });
  await db.insert(members).values([
    { groupId, userId: owner, role: "owner" }, { groupId, userId: actor, role: "admin" }, { groupId, userId: other, role: "member" },
  ]);
  await db.insert(species).values({ id: speciesId, name: "Deletion fixture", slug: `deletion-${speciesId}` });
  await db.insert(trips).values({ id: tripId, groupId, createdByUserId: actor, name: "Synthetic trip", startAt: new Date() });
  await db.insert(catches).values([
    { id: personalCatch, groupId, speciesId, anglerUserId: actor, createdByUserId: owner, caughtAt: new Date(), photoPath: ownedPhoto },
    { id: recordedCatch, groupId, speciesId, anglerUserId: other, createdByUserId: actor, caughtAt: new Date() },
    { id: survivingCatch, groupId, speciesId, anglerUserId: other, createdByUserId: owner, caughtAt: new Date(), tripId, photoPath: ownedPhoto },
  ]);
  await db.insert(spots).values([
    { groupId, createdByUserId: actor, name: "Personal test spot", latitude: 37, longitude: -79 },
    { groupId, createdByUserId: owner, name: "Owner test spot", latitude: 37, longitude: -79 },
  ]);
  await db.insert(invitations).values([
    { groupId, email: "unrelated@example.com", invitedByUserId: actor, tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 60_000) },
    { groupId, email: recipient, invitedByUserId: owner, tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 60_000) },
    { groupId, email: "keep@example.com", invitedByUserId: owner, tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 60_000) },
  ]);
  await db.insert(deliveries).values([{ groupId, email: recipient }, { groupId, email: "keep@example.com" }]);
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    Object.assign(req, { auth: Object.assign(() => ({
      userId: req.get("x-test-user") ?? null, tokenType: "session_token", sessionClaims: {},
      has: () => req.get("x-test-fresh") !== "no",
    }), { [Symbol.for("@clerk/express.auth")]: true }) });
    next();
  });
  app.use(router);
  app.get("/probe", requireAuth, (_req, res) => { res.json({ active: true }); });
  app.get("/in-flight-profile", async (req, res) => { res.json({ user: await ensureFishingUser(req) }); });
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
    await db.delete(trips).where(eq(trips.groupId, groupId));
    await db.delete(spots).where(eq(spots.groupId, groupId));
    await db.delete(invitations).where(eq(invitations.groupId, groupId));
    await db.delete(deliveries).where(eq(deliveries.groupId, groupId));
    await db.delete(members).where(eq(members.groupId, groupId));
    await db.delete(groups).where(eq(groups.id, groupId));
    await db.delete(users).where(inArray(users.id, [owner, actor, other]));
    await db.delete(jobs).where(eq(jobs.userId, actor));
    await db.delete(species).where(eq(species.id, speciesId));
  } finally {
    mock.restoreAll();
    await pool.end();
  }
});

const remove = (userId?: string, confirmation = "DELETE", fresh = true) => fetch(`${base}/me`, {
  method: "DELETE", headers: { "Content-Type": "application/json", ...(userId ? { "x-test-user": userId } : {}), "x-test-fresh": fresh ? "yes" : "no" },
  body: JSON.stringify({ confirmation }),
});

test("requires authentication, exact confirmation, recent authentication and no owned groups", async () => {
  assert.equal((await remove()).status, 401);
  assert.equal((await remove(actor, "delete")).status, 400);
  const reauth = await remove(actor, "DELETE", false);
  assert.equal(reauth.status, 403);
  const hint = await reauth.json() as { clerk_error: { reason: string; metadata: { reverification: { level: string } } } };
  assert.equal(hint.clerk_error.reason, "reverification-error");
  assert.equal(hint.clerk_error.metadata.reverification.level, "first_factor");
  assert.equal((await remove(owner)).status, 409);
  assert.equal((await remove(owner, "DELETE", false)).status, 409);
  assert.equal((await db.select().from(users).where(eq(users.id, actor))).length, 1);
  assert.equal((await db.select().from(catches).where(eq(catches.groupId, groupId))).length, 3);
  assert.deepEqual(deletedIdentities, []);
});

test("removes only the target account's data and queues irreversible cleanup idempotently", async () => {
  assert.equal((await remove(actor)).status, 202);
  assert.equal((await remove(actor)).status, 202);
  assert.equal((await db.select().from(users).where(eq(users.id, actor))).length, 0);
  assert.equal((await db.select().from(users).where(inArray(users.id, [owner, other]))).length, 2);
  assert.equal((await db.select().from(groups).where(eq(groups.id, groupId))).length, 1);
  assert.equal((await db.select().from(members).where(eq(members.groupId, groupId))).length, 2);
  const rows = await db.select().from(catches).where(eq(catches.groupId, groupId));
  assert.deepEqual(rows.map(row => row.id), [survivingCatch]);
  assert.equal(rows[0].tripId, null);
  assert.equal((await db.select().from(spots).where(eq(spots.groupId, groupId))).length, 1);
  assert.equal((await db.select().from(invitations).where(eq(invitations.groupId, groupId))).length, 1);
  assert.equal((await db.select().from(deliveries).where(eq(deliveries.groupId, groupId))).length, 1);
  assert.equal((await fetch(`${base}/probe`, { headers: { "x-test-user": actor } })).status, 410);
  const stale = await fetch(`${base}/in-flight-profile`, { headers: { "x-test-user": actor } });
  assert.deepEqual(await stale.json(), { user: null });
  assert.equal((await db.select().from(users).where(eq(users.id, actor))).length, 0);
});

test("provider failures retain the durable deletion job and photo paths for retry", async () => {
  await processAccountDeletions(actor);
  const [job] = await db.select().from(jobs).where(eq(jobs.userId, actor));
  assert.equal(job.completedAt, null);
  assert.equal(job.identityDeletedAt, null);
  assert.ok(job.photoPaths.includes(ownedPhoto));
  assert.equal(job.attempts, 1);
});

test("retry removes saved and unsaved uploads, revokes login, preserves others' catches and completes", async () => {
  providerFails = false;
  await db.update(jobs).set({ requestedAt: new Date(Date.now() - 20 * 60_000), nextAttemptAt: new Date(0) }).where(eq(jobs.userId, actor));
  await processAccountDeletions(actor);
  const [job] = await db.select().from(jobs).where(eq(jobs.userId, actor));
  assert.ok(job.completedAt);
  assert.ok(job.identityDeletedAt);
  assert.deepEqual(job.photoPaths, []);
  assert.deepEqual(new Set(deletedPhotos), new Set([ownedPhoto, loosePhoto]));
  assert.deepEqual(deletedIdentities, [actor]);
  const [survivor] = await db.select().from(catches).where(eq(catches.id, survivingCatch));
  assert.equal(survivor.photoPath, null);
  await processAccountDeletions(actor);
  assert.deepEqual(deletedIdentities, [actor]);
});

test("upload ownership never matches another user or a path traversal", () => {
  assert.ok(isOwnedUpload(ownedPhoto, actor));
  assert.ok(!isOwnedUpload(ownedPhoto, owner));
  assert.ok(!isOwnedUpload(`/objects/uploads/${groupId}/${actor}/..`, actor));
});
