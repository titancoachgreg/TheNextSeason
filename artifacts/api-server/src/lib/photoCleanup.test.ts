import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { after, before, mock, test } from "node:test";
import express from "express";
import { and, eq, inArray } from "drizzle-orm";
import {
  db, pool, fishingPhotoCleanupsTable as jobs, fishingCatchesTable as catches,
  fishingGroupsTable as groups, fishingGroupMembersTable as members,
  fishingUsersTable as users, fishSpeciesTable as species,
} from "@workspace/db";
import catchRouter from "../routes/catches";
import storageRouter from "../routes/storage";
import workspaceRouter from "../routes/workspace";
import {
  isGroupPhoto, preparePhotoAttachment, processPhotoCleanups, queueGroupPhotoCleanup, queuePhotoCleanup,
} from "./photoCleanup";
import { ObjectNotFoundError, ObjectStorageService, objectStorageClient } from "./objectStorage";

// Default suite uses isolated in-memory storage. The opt-in run really uploads
// tiny PNGs, only under these randomly generated test group/user namespaces.
const live = process.env.PHOTO_CLEANUP_LIVE_STORAGE === "1";
const storage = new ObjectStorageService();
const user = `user_photo_test_${randomUUID()}`;
const member = `user_photo_test_${randomUUID()}`;
const admin = `user_photo_test_${randomUUID()}`;
const group = randomUUID();
const otherGroup = randomUUID();
const pagedGroup = randomUUID();
const finalScanGroup = randomUUID();
const speciesId = randomUUID();
const catchIds = Array.from({ length: 6 }, () => randomUUID());
const paths: string[] = [];
const objects = new Set<string>();
let failing = false;
let server: ReturnType<ReturnType<typeof express>["listen"]>;
let base: string;
const originalDelete = ObjectStorageService.prototype.deleteObjectEntityFile;

async function upload(groupId: string): Promise<string> {
  let path: string;
  if (live) {
    const url = await storage.getObjectEntityUploadURL(groupId, user);
    path = storage.normalizeObjectEntityPath(url);
    const response = await fetch(url, {
      method: "PUT", headers: { "Content-Type": "image/png" },
      body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6l1sAAAAASUVORK5CYII=", "base64"),
    });
    assert.equal(response.ok, true, `Synthetic upload returned ${response.status}`);
  } else {
    path = `/objects/uploads/${groupId}/${user}/${randomUUID()}`;
    objects.add(path);
  }
  paths.push(path);
  return path;
}

before(async () => {
  if (!live) {
    mock.method(ObjectStorageService.prototype, "getPrivateObjectDir", () => "/synthetic-bucket/private");
    mock.method(ObjectStorageService.prototype, "getObjectEntityUploadURL", async (groupId: string, userId: string) =>
      `https://storage.googleapis.com/synthetic-bucket/private/uploads/${groupId}/${userId}/${randomUUID()}`);
    mock.method(ObjectStorageService.prototype, "getObjectEntityFile", async (path: string) => {
      if (!objects.has(path)) throw new ObjectNotFoundError();
      return {};
    });
    mock.method(objectStorageClient, "bucket", () => ({
      getFiles: async ({ prefix, maxResults, pageToken }: {
        prefix: string; maxResults?: number; pageToken?: string;
      }) => {
        if (failing) throw new Error("Synthetic storage outage");
        const allFiles = [...objects].map(path => ({ name: `private/${path.slice("/objects/".length)}` }))
          .filter(file => file.name.startsWith(prefix)).sort((a, b) => a.name.localeCompare(b.name));
        const remaining = allFiles.filter(file => !pageToken || file.name > pageToken);
        const limit = maxResults ?? remaining.length;
        const page = remaining.slice(0, limit);
        const nextQuery = remaining.length > page.length && page.length
          ? { pageToken: page[page.length - 1].name }
          : {};
        return [page, nextQuery];
      },
    }));
  }
  mock.method(ObjectStorageService.prototype, "deleteObjectEntityFile", async function(this: ObjectStorageService, path: string) {
    assert.ok(paths.includes(path), "Never touch non-test uploads");
    if (failing) throw new Error("Synthetic storage outage");
    if (live) return originalDelete.call(this, path);
    if (!objects.delete(path)) throw new ObjectNotFoundError();
  });
  await db.insert(users).values([user, member, admin].map(id => ({ id, displayName: "Synthetic photo test", email: `${id}@example.com` })));
  await db.insert(groups).values([group, otherGroup].map(id => ({ id, name: "Synthetic photo test", ownerUserId: user, inviteCode: randomUUID() })));
  await db.insert(members).values([
    { groupId: group, userId: user, role: "owner" },
    { groupId: otherGroup, userId: user, role: "owner" },
    { groupId: group, userId: member, role: "member" },
    { groupId: group, userId: admin, role: "admin" },
  ]);
  await db.insert(species).values({ id: speciesId, name: "Synthetic photo test", slug: randomUUID() });
  const shared = await upload(group);
  const single = await upload(group);
  const foreign = await upload(otherGroup);
  const loose = await upload(group);
  assert.ok(loose);
  await db.insert(catches).values(catchIds.map((id, i) => ({
    id, groupId: i === 5 ? otherGroup : group, speciesId, anglerUserId: user, createdByUserId: i === 0 ? member : user,
    caughtAt: new Date(), photoPath: i < 2 ? shared : i === 2 ? single : foreign,
  })));
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    Object.assign(req, { auth: Object.assign(() => ({
      userId: req.get("x-test-user") ?? null, tokenType: "session_token", sessionClaims: {},
    }), { [Symbol.for("@clerk/express.auth")]: true }) });
    next();
  });
  app.use(catchRouter, storageRouter, workspaceRouter);
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  base = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  if (server) await new Promise<void>(resolve => server.close(() => resolve()));
  mock.restoreAll();
  try {
    if (live) for (const path of paths) {
      try { await originalDelete.call(storage, path); }
      catch (error) { if (!(error instanceof ObjectNotFoundError)) throw error; }
    }
    await db.delete(catches).where(inArray(catches.groupId, [group, otherGroup]));
    await db.delete(members).where(inArray(members.groupId, [group, otherGroup]));
    await db.delete(groups).where(inArray(groups.id, [group, otherGroup]));
    await db.delete(jobs).where(inArray(jobs.groupId, [group, otherGroup, pagedGroup, finalScanGroup]));
    await db.delete(users).where(inArray(users.id, [user, member, admin]));
    await db.delete(species).where(eq(species.id, speciesId));
  } finally { await pool.end(); }
});

function request(path: string, method: string, body?: object, actor: string | null = user) {
  return fetch(`${base}${path}`, {
    method, headers: { "Content-Type": "application/json", "x-fishing-group-id": group, ...(actor ? { "x-test-user": actor } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
}
async function requestUpload(groupId = group): Promise<string> {
  const response = await fetch(`${base}/storage/uploads/request-url`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-fishing-group-id": groupId,
      "x-test-user": user,
    },
    body: JSON.stringify({ name: "synthetic.png", size: 68, contentType: "image/png" }),
  });
  assert.equal(response.status, 200);
  const result = await response.json() as { uploadURL: string; objectPath: string };
  if (live) {
    const uploaded = await fetch(result.uploadURL, {
      method: "PUT",
      headers: { "Content-Type": "image/png" },
      body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6l1sAAAAASUVORK5CYII=", "base64"),
    });
    assert.equal(uploaded.ok, true, `Synthetic upload returned ${uploaded.status}`);
  } else {
    objects.add(result.objectPath);
  }
  paths.push(result.objectPath);
  return result.objectPath;
}
async function due(settled = true) {
  await db.update(jobs).set({
    nextAttemptAt: new Date(0), ...(settled ? { requestedAt: new Date(Date.now() - 17 * 60_000) } : {}),
  }).where(eq(jobs.groupId, group));
}
async function exists(path: string): Promise<boolean> {
  try { await storage.getObjectEntityFile(path); return true; }
  catch (error) { if (error instanceof ObjectNotFoundError) return false; throw error; }
}

test("issued uploads are tracked, wait for signed PUT expiry, and stop cleanup when attached", async () => {
  const orphan = await requestUpload();
  let [job] = await db.select().from(jobs).where(and(eq(jobs.groupId, group), eq(jobs.objectPath, orphan)));
  assert.ok(job, "URL issuance must create a durable cleanup record");
  await db.update(jobs).set({ nextAttemptAt: new Date(0) }).where(eq(jobs.id, job.id));
  await processPhotoCleanups(group);
  assert.equal(await exists(orphan), true, "an upload must not be deleted while its signed PUT can still be used");

  await db.update(jobs).set({
    requestedAt: new Date(Date.now() - 17 * 60_000),
    nextAttemptAt: new Date(0),
  }).where(eq(jobs.id, job.id));
  await processPhotoCleanups(group);
  assert.equal(await exists(orphan), false);
  assert.equal((await db.select().from(jobs).where(eq(jobs.id, job.id))).length, 0);

  const attached = await requestUpload();
  const targetCatch = catchIds[4];
  assert.equal((await request(`/catches/${targetCatch}`, "PATCH", { photoPath: attached })).status, 200);
  assert.equal((await db.select().from(jobs).where(and(eq(jobs.groupId, group), eq(jobs.objectPath, attached)))).length, 0);
  await db.update(catches).set({ photoPath: paths[2] }).where(eq(catches.id, targetCatch));
  assert.equal(await exists(attached), true);
  if (!live) objects.delete(attached);
});

test("rejects unsafe and cross-group photo attachments", async () => {
  assert.equal(isGroupPhoto(`${paths[0]}/../extra`, group), false);
  assert.equal(isGroupPhoto(paths[2], group), false);
  await assert.rejects(db.transaction(tx => preparePhotoAttachment(tx, paths[2], group)), /belong to this group/);
  assert.equal((await request(`/catches/${catchIds[0]}`, "PATCH", { photoPath: paths[2] })).status, 400);
  assert.equal((await request("/storage/uploads", "DELETE", { objectPath: paths[2] })).status, 403);
});

test("only admins and owners can delete catches; cleanup remains atomic and retryable", async () => {
  assert.equal((await request(`/catches/${catchIds[0]}`, "DELETE", undefined, null)).status, 401);
  // Members cannot delete even a catch they recorded.
  assert.equal((await request(`/catches/${catchIds[0]}`, "DELETE", undefined, member)).status, 403);
  assert.equal((await request(`/catches/${catchIds[1]}`, "DELETE", undefined, member)).status, 403);
  await assert.rejects(db.transaction(async tx => {
    const removed = await tx.delete(catches).where(eq(catches.id, catchIds[0])).returning({ photoPath: catches.photoPath });
    await queuePhotoCleanup(tx, group, removed.map(row => row.photoPath));
    throw new Error("Synthetic rollback");
  }), /Synthetic rollback/);
  assert.equal((await db.select().from(jobs).where(eq(jobs.groupId, group))).length, 0);
  assert.equal((await db.select().from(catches).where(eq(catches.id, catchIds[0]))).length, 1);
  // Admins can delete catches recorded by other group members.
  assert.equal((await request(`/catches/${catchIds[2]}`, "DELETE", undefined, admin)).status, 204);
  failing = true;
  assert.equal((await request(`/catches/${catchIds[0]}`, "DELETE")).status, 204);
  await processPhotoCleanups(group);
  const queued = await db.select().from(jobs).where(eq(jobs.groupId, group));
  assert.equal(queued.length, 2);
  assert.ok(queued.every(job => job.attempts === 1));
  assert.equal(await exists(paths[0]), true);
  assert.equal(await exists(paths[1]), true);
  failing = false;
  await due();
  await processPhotoCleanups(group);
  assert.equal(await exists(paths[1]), false);
  assert.equal(await exists(paths[0]), true);
  assert.equal((await request(`/catches/${catchIds[1]}`, "DELETE")).status, 204);
  await due();
  await processPhotoCleanups(group);
  assert.equal(await exists(paths[0]), false);
});

test("photo replacement and detachment queue the actual old path and missing bytes complete safely", async () => {
  const oldPath = await upload(group);
  const nextPath = await upload(group);
  await db.update(catches).set({ photoPath: oldPath }).where(eq(catches.id, catchIds[3]));
  assert.equal((await request(`/catches/${catchIds[3]}`, "PATCH", { photoPath: nextPath })).status, 200);
  assert.equal((await request("/storage/uploads", "DELETE", { objectPath: nextPath, catchId: catchIds[3] })).status, 204);
  await storage.deleteObjectEntityFile(oldPath); // Already gone is success, not an endless retry.
  await due();
  await processPhotoCleanups(group);
  assert.equal(await exists(nextPath), false);
  assert.equal((await db.select().from(jobs).where(and(eq(jobs.groupId, group), eq(jobs.objectPath, oldPath)))).length, 0);
});

test("a concurrent attachment holds the photo lock until its catch reference commits", async () => {
  const path = await upload(group);
  await db.transaction(tx => queuePhotoCleanup(tx, group, [path]));
  await due();
  let release!: () => void;
  let ready!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const locked = new Promise<void>(resolve => { ready = resolve; });
  const attachment = db.transaction(async tx => {
    await preparePhotoAttachment(tx, path, group);
    await tx.update(catches).set({ photoPath: path }).where(eq(catches.id, catchIds[3]));
    ready();
    await gate;
  });
  await locked;
  const cleanup = processPhotoCleanups(group);
  release();
  await Promise.all([attachment, cleanup]);
  assert.equal(await exists(path), true);
  await db.update(catches).set({ photoPath: null }).where(eq(catches.id, catchIds[3]));
  await db.transaction(tx => queuePhotoCleanup(tx, group, [path]));
  await due();
  await processPhotoCleanups(group);
  assert.equal(await exists(path), false);
});

test("group deletion commits during outages; retry scans only its uploads after signed PUT expiry", async () => {
  const sharedAcrossGroups = await upload(group);
  await db.update(catches).set({ photoPath: sharedAcrossGroups }).where(inArray(catches.id, [catchIds[4], catchIds[5]]));
  failing = true;
  const badConfirmation = await request("/groups/current", "DELETE", { groupId: group, confirmationName: "wrong" });
  assert.equal(badConfirmation.status, 400);
  assert.equal((await request("/groups/current", "DELETE", { groupId: group, confirmationName: "Synthetic photo test" })).status, 204);
  assert.equal((await db.select().from(groups).where(eq(groups.id, group))).length, 0);
  assert.equal((await db.select().from(catches).where(eq(catches.groupId, group))).length, 0);
  await processPhotoCleanups(group);
  assert.ok((await db.select().from(jobs).where(eq(jobs.groupId, group))).length > 0);
  failing = false;
  await due(false);
  await processPhotoCleanups(group);
  assert.equal(await exists(paths[2]), true); // Belongs to the surviving group, despite the bad historical reference.
  assert.ok((await db.select().from(jobs).where(eq(jobs.groupId, group))).length > 0);
  await due();
  await processPhotoCleanups(group);
  await due();
  await processPhotoCleanups(group);
  assert.equal(await exists(paths[3]), false); // Unattached group upload discovered by prefix scan.
  assert.equal(await exists(paths[2]), true);
  assert.equal(await exists(sharedAcrossGroups), true);
  assert.equal((await db.select().from(jobs).where(eq(jobs.groupId, group))).length, 1);
  assert.equal((await db.select().from(catches).where(eq(catches.id, catchIds[5]))).length, 1);
  await db.update(catches).set({ photoPath: paths[2] }).where(eq(catches.id, catchIds[5]));
  await due();
  await processPhotoCleanups(group);
  assert.equal(await exists(sharedAcrossGroups), false);
  assert.equal((await db.select().from(jobs).where(eq(jobs.groupId, group))).length, 0);
});

test("group prefix scans continue across pages and resume the same cursor after a storage failure", { skip: live }, async () => {
  const expectedPaths = Array.from({ length: 205 }, () => {
    const path = `/objects/uploads/${pagedGroup}/${user}/${randomUUID()}`;
    objects.add(path);
    paths.push(path);
    return path;
  }).sort();
  await db.transaction(tx => queueGroupPhotoCleanup(tx, pagedGroup));
  await db.update(jobs).set({ requestedAt: new Date(Date.now() - 17 * 60_000), nextAttemptAt: new Date(0) })
    .where(eq(jobs.groupId, pagedGroup));

  await processPhotoCleanups(pagedGroup);
  let [scan] = await db.select().from(jobs).where(and(eq(jobs.groupId, pagedGroup), eq(jobs.objectPath, "")));
  assert.ok(scan?.listingCursor, "the first page must persist a continuation cursor");
  const savedCursor = scan.listingCursor;
  assert.equal((await db.select().from(jobs).where(eq(jobs.groupId, pagedGroup))).length, 101);

  // Simulate a worker stopping after its claim transaction but before saving the
  // page. The durable cursor must still be usable by the restarted worker.
  await db.update(jobs).set({ scanLeaseId: randomUUID(), nextAttemptAt: new Date(0) }).where(eq(jobs.id, scan.id));
  await processPhotoCleanups(pagedGroup);
  [scan] = await db.select().from(jobs).where(eq(jobs.id, scan.id));
  assert.notEqual(scan.listingCursor, savedCursor, "a recovered claim must continue after the already committed page");
  const recoveredCursor = scan.listingCursor;

  failing = true;
  await db.update(jobs).set({ nextAttemptAt: new Date(0) }).where(eq(jobs.id, scan.id));
  await processPhotoCleanups(pagedGroup);
  [scan] = await db.select().from(jobs).where(eq(jobs.id, scan.id));
  assert.equal(scan.listingCursor, recoveredCursor, "a failed page must not advance the durable cursor");
  assert.equal(scan.attempts, 1);

  failing = false;
  for (let attempt = 0; attempt < 40; attempt++) {
    await db.update(jobs).set({ nextAttemptAt: new Date(0) }).where(eq(jobs.groupId, pagedGroup));
    await processPhotoCleanups(pagedGroup);
    const remaining = await db.select({ id: jobs.id }).from(jobs).where(eq(jobs.groupId, pagedGroup)).limit(1);
    if (!remaining.length) break;
  }

  assert.equal((await db.select().from(jobs).where(eq(jobs.groupId, pagedGroup))).length, 0);
  for (const path of expectedPaths) assert.equal(await exists(path), false, `${path} should be removed after all pages resume`);
});

test("deleted-group scanning runs a fresh prefix pass after signed uploads expire", { skip: live }, async () => {
  await db.transaction(tx => queueGroupPhotoCleanup(tx, finalScanGroup));
  await db.update(jobs).set({ nextAttemptAt: new Date(0) }).where(eq(jobs.groupId, finalScanGroup));
  await processPhotoCleanups(finalScanGroup);
  let [scan] = await db.select().from(jobs).where(eq(jobs.groupId, finalScanGroup));
  assert.ok(scan?.scanCompletedAt, "the initial empty scan should be durably marked complete");

  // This simulates an authorized signed PUT that completes after the first pass.
  const lateUpload = `/objects/uploads/${finalScanGroup}/${user}/${randomUUID()}`;
  objects.add(lateUpload);
  paths.push(lateUpload);
  await db.update(jobs).set({
    requestedAt: new Date(Date.now() - 17 * 60_000),
    nextAttemptAt: new Date(0),
  }).where(eq(jobs.id, scan.id));

  await processPhotoCleanups(finalScanGroup);
  assert.equal((await db.select().from(jobs).where(and(eq(jobs.groupId, finalScanGroup), eq(jobs.objectPath, "")))).length, 0);
  assert.equal((await db.select().from(jobs).where(and(eq(jobs.groupId, finalScanGroup), eq(jobs.objectPath, lateUpload)))).length, 1);

  await db.update(jobs).set({ nextAttemptAt: new Date(0) }).where(eq(jobs.groupId, finalScanGroup));
  await processPhotoCleanups(finalScanGroup);
  assert.equal(await exists(lateUpload), false, "the late upload discovered in the final pass should be removed");
  assert.equal((await db.select().from(jobs).where(eq(jobs.groupId, finalScanGroup))).length, 0);
});
