import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { after, mock, test } from "node:test";
import { clerkClient } from "@clerk/express";
import { ReplitConnectors } from "@replit/connectors-sdk";
import { eq, inArray } from "drizzle-orm";
import { db, pool, fishingAccountDeletionsTable as jobs, fishingUsersTable as users } from "@workspace/db";
import { processAccountDeletions } from "./accountDeletion";
import { ObjectStorageService, objectStorageClient } from "./objectStorage";
import {
  alertOverdueAccountDeletions, deletionDiagnostic, isDeletionOverdue, listDeletionDiagnostics,
  OVERDUE_AFTER_MS, retryAccountDeletion,
} from "./accountDeletionOperations";

const exec = promisify(execFile);
const ids = [0, 1, 2, 3].map(() => `user_synthetic_ops_${randomUUID()}`);
const [target, waiting, photoOnly, missing] = ids;
const photo = `/objects/uploads/${randomUUID()}/${target}/${randomUUID()}`;
const photo2 = `/objects/uploads/${randomUUID()}/${photoOnly}/${randomUUID()}`;
let identityFails = true;
let photoFails = true;
let scanFails = false;
let mailFails = false;
let sends = 0;
let rawMail = "";

mock.method(clerkClient.users, "deleteUser", async (id: string) => {
  assert.ok(ids.includes(id), "never delete real identities");
  if (id === missing) throw Object.assign(new Error("not found"), { status: 404 });
  if (identityFails) throw new Error("private provider error with email and URL must never escape");
  return { id, deleted: true };
});
mock.method(ObjectStorageService.prototype, "getPrivateObjectDir", () => "/synthetic/private");
mock.method(objectStorageClient, "bucket", () => ({
  getFiles: async () => { if (scanFails) throw new Error("synthetic scan failure"); return [[]]; },
}));
mock.method(ObjectStorageService.prototype, "deleteObjectEntityFile", async (path: string) => {
  assert.ok([photo, photo2].includes(path), "never delete real photos");
  if (photoFails) throw new Error("synthetic photo failure");
});
mock.method(ReplitConnectors.prototype, "proxy", async (connector: string, path: string, init?: { body: string }) => {
  assert.equal(connector, "google-mail");
  if (path.endsWith("/profile")) return new Response(JSON.stringify({ emailAddress: "synthetic-operator@example.invalid" }));
  assert.ok(path.endsWith("/messages/send"));
  sends++;
  if (mailFails) return new Response("private mail error", { status: 503 });
  const { raw } = JSON.parse(init!.body);
  rawMail = Buffer.from(raw, "base64url").toString("utf8");
  return new Response(JSON.stringify({ id: "synthetic-message" }));
});

after(async () => {
  try { await db.delete(jobs).where(inArray(jobs.userId, ids)); }
  finally { mock.restoreAll(); await pool.end(); }
});

async function job(id = target) {
  const [row] = await db.select().from(jobs).where(eq(jobs.userId, id));
  assert.ok(row);
  return row;
}
const dueAgain = (id = target) => db.update(jobs).set({ nextAttemptAt: new Date(0) }).where(eq(jobs.userId, id));

test("durable cleanup operations with synthetic providers, restart, alert failure and eventual recovery", async t => {
  await db.insert(jobs).values([
    { userId: target, photoPaths: [photo], requestedAt: new Date(Date.now() - 60 * 60_000) },
    { userId: waiting, identityDeletedAt: new Date(), attempts: 100 },
    { userId: photoOnly, identityDeletedAt: new Date(), photoPaths: [photo2], requestedAt: new Date(Date.now() - 60 * 60_000) },
    { userId: missing, requestedAt: new Date(Date.now() - 60 * 60_000) },
  ]);

  await t.test("healthy signed-upload wait is never a failure, irrespective of attempt count", async () => {
    await processAccountDeletions(waiting);
    const row = await job(waiting);
    assert.equal(row.completedAt, null);
    assert.equal(row.consecutiveFailures, 0);
    assert.equal(row.firstFailureAt, null);
    assert.deepEqual(row.failureKinds, []);
    assert.equal(deletionDiagnostic(row).status, "waiting_for_upload_expiry");
    assert.ok(!isDeletionOverdue(row));
    assert.ok(row.nextAttemptAt.getTime() >= row.requestedAt.getTime() + 16 * 60_000);
    await alertOverdueAccountDeletions(row.maintenanceId);
    assert.equal(sends, 0);
  });

  await t.test("counts failing passes, not photos or expiry waits; stage failures are explicit", async () => {
    scanFails = true;
    await processAccountDeletions(target);
    scanFails = false;
    let row = await job();
    assert.equal(row.consecutiveFailures, 1);
    assert.deepEqual(new Set(row.failureKinds), new Set(["photo_scan", "photo_removal", "identity_provider"]));
    assert.equal(row.completedAt, null);
    await dueAgain();
    await processAccountDeletions(target);
    row = await job();
    assert.equal(row.consecutiveFailures, 2);
    // Even old requests do not alert for a newly encountered failure.
    await alertOverdueAccountDeletions(row.maintenanceId);
    assert.equal(sends, 0);
    await db.update(jobs).set({ firstFailureAt: new Date(Date.now() - OVERDUE_AFTER_MS - 1_000) }).where(eq(jobs.userId, target));
    assert.ok(!isDeletionOverdue(await job()), "age alone is not enough");
  });

  await t.test("a new worker process resumes the persisted job without profiles or real providers", async () => {
    await dueAgain();
    await exec(process.execPath, ["--import", "tsx", "src/test-support/accountDeletionWorker.ts", "fail-pass", target, photo]);
    const row = await job();
    assert.equal(row.consecutiveFailures, 3);
    assert.ok(isDeletionOverdue(row));
    assert.deepEqual(row.photoPaths, [photo]);
    assert.equal((await db.select().from(users).where(eq(users.id, target))).length, 0);
  });

  await t.test("mail failure persists retry backoff; concurrent monitors send once after recovery", async () => {
    let row = await job();
    mailFails = true;
    await alertOverdueAccountDeletions(row.maintenanceId);
    row = await job();
    assert.equal(sends, 1);
    assert.equal(row.lastAlertAt, null);
    assert.equal(row.alertFailures, 1);
    assert.ok(row.nextAlertAt.getTime() > Date.now());
    await alertOverdueAccountDeletions(row.maintenanceId);
    assert.equal(sends, 1);
    mailFails = false;
    await db.update(jobs).set({ nextAlertAt: new Date(0) }).where(eq(jobs.userId, target));
    await Promise.all([alertOverdueAccountDeletions(row.maintenanceId), alertOverdueAccountDeletions(row.maintenanceId)]);
    row = await job();
    assert.equal(sends, 2);
    assert.ok(row.lastAlertAt);
    assert.equal(row.alertFailures, 0);
    assert.ok(row.nextAlertAt.getTime() > Date.now() + 23 * 60 * 60_000);
    const body = Buffer.from(rawMail.split("\r\n\r\n")[1], "base64").toString();
    assert.ok(body.includes(row.maintenanceId));
    assert.ok(body.includes("--confirm"));
    assert.ok(!body.includes(target));
    assert.ok(!body.includes(photo));
    assert.ok(!body.includes("synthetic-operator@example.invalid"));
    assert.ok(!/[^\s]+@[^\s]+\.[^\s]+/.test(body), "no email addresses in the alert body");
    assert.ok(!body.includes("private provider error"));
  });

  await t.test("alert cooldown survives another process restart", async () => {
    const reference = (await job()).maintenanceId;
    await exec(process.execPath, ["--import", "tsx", "src/test-support/accountDeletionWorker.ts", "check-cooldown", reference]);
    assert.equal((await job()).alertFailures, 0);
    assert.equal(sends, 2);
  });

  await t.test("storage-only failures alert even after identity deletion; 404 is successful deletion", async () => {
    for (let pass = 0; pass < 3; pass++) {
      await dueAgain(photoOnly);
      await processAccountDeletions(photoOnly);
    }
    await db.update(jobs).set({ firstFailureAt: new Date(Date.now() - OVERDUE_AFTER_MS - 1_000) }).where(eq(jobs.userId, photoOnly));
    const row = await job(photoOnly);
    assert.ok(isDeletionOverdue(row));
    assert.deepEqual(row.failureKinds, ["photo_removal"]);
    await alertOverdueAccountDeletions(row.maintenanceId);
    assert.equal(sends, 3);
    await processAccountDeletions(missing);
    assert.ok((await job(missing)).completedAt);
    assert.equal((await job(missing)).consecutiveFailures, 0);
  });

  await t.test("operator command requires exact reference and confirmation, never resets history", async () => {
    const row = await job();
    await assert.rejects(exec(process.execPath, ["--import", "tsx", "src/maintenance/accountDeletions.ts", "retry", row.maintenanceId]));
    assert.equal((await job()).consecutiveFailures, 3);
    await exec(process.execPath, ["--import", "tsx", "src/maintenance/accountDeletions.ts", "retry", row.maintenanceId, "--confirm"]);
    assert.equal((await job()).consecutiveFailures, 3);
    assert.ok((await job()).nextAttemptAt.getTime() <= Date.now());
    assert.equal(await retryAccountDeletion(randomUUID()), false);
    const diagnostics = await listDeletionDiagnostics();
    const safe = JSON.stringify(diagnostics.jobs.find(item => item.reference === row.maintenanceId));
    assert.ok(!safe.includes(target));
    assert.ok(!safe.includes("/objects/"));
    assert.ok(!safe.includes("@"));
  });

  await t.test("identity-only failure remains actionable after storage recovers", async () => {
    photoFails = false;
    await dueAgain();
    await processAccountDeletions(target);
    const row = await job();
    assert.deepEqual(row.photoPaths, []);
    assert.deepEqual(row.failureKinds, ["identity_provider"]);
    assert.equal(row.identityDeletedAt, null);
    assert.equal(row.completedAt, null);
    assert.ok(isDeletionOverdue(row));
  });

  await t.test("a healthy pass clears an earlier incident even while uploads are settling", async () => {
    await db.update(jobs).set({
      consecutiveFailures: 4, firstFailureAt: new Date(Date.now() - OVERDUE_AFTER_MS - 1_000),
      failureKinds: ["photo_scan"], nextAttemptAt: new Date(0),
    }).where(eq(jobs.userId, waiting));
    await processAccountDeletions(waiting);
    const row = await job(waiting);
    assert.equal(row.completedAt, null);
    assert.equal(row.consecutiveFailures, 0);
    assert.equal(row.firstFailureAt, null);
    assert.ok(!isDeletionOverdue(row));
    await alertOverdueAccountDeletions(row.maintenanceId);
    assert.equal(sends, 3);
  });

  await t.test("eventual recovery completes cleanup without resurrecting profiles or sending more alerts", async () => {
    identityFails = false;
    photoFails = false;
    await dueAgain();
    await processAccountDeletions(target);
    const row = await job();
    assert.ok(row.completedAt);
    assert.deepEqual(row.photoPaths, []);
    assert.equal(row.consecutiveFailures, 0);
    assert.equal(row.firstFailureAt, null);
    assert.deepEqual(row.failureKinds, []);
    assert.equal(await retryAccountDeletion(row.maintenanceId), false);
    await alertOverdueAccountDeletions(row.maintenanceId);
    assert.equal(sends, 3);
    assert.equal((await db.select().from(users).where(inArray(users.id, ids))).length, 0);
  });
});
