import { and, eq, lte, sql } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { db, fishingCatchesTable as catches, fishingPhotoCleanupsTable as jobs } from "@workspace/db";
import { ObjectNotFoundError, ObjectStorageService, objectStorageClient } from "./objectStorage";
import { logger } from "./logger";

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
const storage = new ObjectStorageService();
const SETTLE_MS = 16 * 60_000; // Signed PUTs can still finish for 15 minutes.
const LIST_PAGE_SIZE = 100;
const SCAN_LEASE_MS = 5 * 60_000;
const legacyPattern = /^\/objects\/uploads\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isGroupPhoto(path: string, groupId: string): boolean {
  const parts = path.split("/");
  return parts.length === 6 && parts[1] === "objects" && parts[2] === "uploads"
    && parts[3] === groupId && /^[\w-]+$/.test(parts[4]) && /^[\w-]+$/.test(parts[5]);
}

export function isLegacyPhoto(path: string): boolean { return legacyPattern.test(path); }

export async function lockPhoto(tx: Transaction, path: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`photo:${path}`}, 0))`);
}

// Only call for paths read from the affected catch rows, or a verified own upload.
export async function queuePhotoCleanup(tx: Transaction, groupId: string, paths: (string | null)[], requestedAt?: Date): Promise<void> {
  const eligible = [...new Set(paths.filter((path): path is string =>
    path !== null && (isGroupPhoto(path, groupId) || isLegacyPhoto(path))))];
  if (eligible.length) await tx.insert(jobs).values(eligible.map(objectPath => ({
    groupId, objectPath, ...(requestedAt ? { requestedAt } : {}),
  }))).onConflictDoNothing();
}

export async function queueGroupPhotoCleanup(tx: Transaction, groupId: string): Promise<void> {
  await tx.insert(jobs).values({ groupId, objectPath: "" }).onConflictDoNothing();
}

export class PhotoUnavailableError extends Error {}

// Hold this lock through the catch write. Cleanup cannot remove a newly attached photo.
export async function preparePhotoAttachment(tx: Transaction, path: string | null | undefined, groupId: string): Promise<void> {
  if (!path) return;
  await lockPhoto(tx, path);
  if (!isGroupPhoto(path, groupId)) {
    // Old unscoped photos can only be reused from an existing catch in this group.
    const [reference] = isLegacyPhoto(path) ? await tx.select({ id: catches.id }).from(catches)
      .where(and(eq(catches.groupId, groupId), eq(catches.photoPath, path))).limit(1) : [];
    if (!reference) throw new PhotoUnavailableError("Photo must belong to this group");
  }
  try { await storage.getObjectEntityFile(path); }
  catch (error) {
    if (isMissing(error)) throw new PhotoUnavailableError("Photo no longer exists. Upload it again.");
    throw error;
  }
  // Uploads are queued for expiry when their signed URL is issued. Once this
  // transaction attaches one, stop treating it as an abandoned upload.
  if (isGroupPhoto(path, groupId)) {
    await tx.delete(jobs).where(and(eq(jobs.groupId, groupId), eq(jobs.objectPath, path)));
  }
}

function isMissing(error: unknown): boolean {
  return error instanceof ObjectNotFoundError || (error as { code?: number })?.code === 404;
}

interface GroupUploadPage {
  paths: string[];
  nextCursor: string | null;
}

async function listGroupUploadsPage(groupId: string, cursor: string | null): Promise<GroupUploadPage> {
  if (!/^[\w-]+$/.test(groupId)) throw new Error("Invalid group ID");
  const dir = storage.getPrivateObjectDir().replace(/^\/|\/$/g, "");
  const slash = dir.indexOf("/");
  if (slash < 1) throw new Error("Invalid private object directory");
  const root = `${dir.slice(slash + 1)}/`;
  const [files, nextQuery] = await objectStorageClient.bucket(dir.slice(0, slash)).getFiles({
    prefix: `${root}uploads/${groupId}/`,
    autoPaginate: false,
    maxResults: LIST_PAGE_SIZE,
    ...(cursor ? { pageToken: cursor } : {}),
  });
  return {
    paths: files.map(file => `/objects/${file.name.slice(root.length)}`).filter(path => isGroupPhoto(path, groupId)),
    nextCursor: nextQuery.pageToken ?? null,
  };
}

interface GroupScanClaim {
  id: string;
  groupId: string;
  requestedAt: Date;
  cursor: string | null;
  scanStartedAt: Date;
  leaseId: string;
}

async function claimGroupScan(id: string): Promise<GroupScanClaim | null> {
  return db.transaction(async tx => {
    const [job] = await tx.select().from(jobs)
      .where(and(eq(jobs.id, id), eq(jobs.objectPath, ""), lte(jobs.nextAttemptAt, new Date())))
      .for("update", { skipLocked: true });
    if (!job) return null;
    const now = new Date();
    const finalScanDue = job.scanCompletedAt !== null
      && now.getTime() >= job.requestedAt.getTime() + SETTLE_MS;
    const cursor = finalScanDue ? null : job.listingCursor;
    const scanStartedAt = finalScanDue || job.scanStartedAt === null ? now : job.scanStartedAt;
    const leaseId = randomUUID();
    await tx.update(jobs).set({
      ...(finalScanDue ? { listingCursor: null, scanCompletedAt: null } : {}),
      ...(finalScanDue || job.scanStartedAt === null ? { scanStartedAt } : {}),
      scanLeaseId: leaseId,
      nextAttemptAt: new Date(now.getTime() + SCAN_LEASE_MS),
    }).where(eq(jobs.id, id));
    return {
      id,
      groupId: job.groupId,
      requestedAt: job.requestedAt,
      cursor,
      scanStartedAt,
      leaseId,
    };
  });
}

async function recordGroupScanFailure(claim: GroupScanClaim): Promise<void> {
  await db.transaction(async tx => {
    const [job] = await tx.select().from(jobs)
      .where(and(eq(jobs.id, claim.id), eq(jobs.scanLeaseId, claim.leaseId)))
      .for("update", { skipLocked: true });
    if (!job) return;
    await tx.update(jobs).set({
      attempts: job.attempts + 1,
      scanLeaseId: null,
      nextAttemptAt: new Date(Date.now() + Math.min(60 * 60_000, 30_000 * 2 ** Math.min(job.attempts, 7))),
    }).where(eq(jobs.id, claim.id));
  });
}

async function saveGroupScanPage(claim: GroupScanClaim, page: GroupUploadPage): Promise<void> {
  await db.transaction(async tx => {
    const [job] = await tx.select().from(jobs)
      .where(and(eq(jobs.id, claim.id), eq(jobs.scanLeaseId, claim.leaseId)))
      .for("update", { skipLocked: true });
    if (!job) return;

    await queuePhotoCleanup(tx, claim.groupId, page.paths, claim.requestedAt);
    const completedAt = page.nextCursor ? null : new Date();
    if (completedAt && claim.scanStartedAt.getTime() >= claim.requestedAt.getTime() + SETTLE_MS) {
      await tx.delete(jobs).where(eq(jobs.id, claim.id));
      return;
    }

    const nextAttemptAt = page.nextCursor
      ? new Date()
      : new Date(claim.requestedAt.getTime() + SETTLE_MS);
    await tx.update(jobs).set({
      listingCursor: page.nextCursor,
      scanCompletedAt: completedAt,
      scanLeaseId: null,
      attempts: 0,
      nextAttemptAt,
    }).where(eq(jobs.id, claim.id));
  });
}

async function processGroupScan(id: string): Promise<void> {
  const claim = await claimGroupScan(id);
  if (!claim) return;
  try {
    // Storage latency is kept outside both the claim and page-commit transactions.
    const page = await listGroupUploadsPage(claim.groupId, claim.cursor);
    await saveGroupScanPage(claim, page);
  } catch {
    try { await recordGroupScanFailure(claim); }
    catch { /* The durable lease expires and makes this page claimable again. */ }
    logger.warn({ cleanupId: id }, "Photo prefix scan deferred; durable job will retry");
  }
}

export async function processPhotoCleanups(onlyGroupId?: string): Promise<void> {
  const due = await db.select({ id: jobs.id, objectPath: jobs.objectPath }).from(jobs).where(and(
    lte(jobs.nextAttemptAt, new Date()), onlyGroupId ? eq(jobs.groupId, onlyGroupId) : undefined,
  )).orderBy(jobs.nextAttemptAt).limit(20);
  const results = await Promise.allSettled(due.map(async ({ id, objectPath }) => {
    if (objectPath === "") {
      await processGroupScan(id);
      return;
    }
    await db.transaction(async tx => {
      // Same lock order as photo detachment: photo first, then job row.
      if (objectPath) await lockPhoto(tx, objectPath);
      const [job] = await tx.select().from(jobs).where(and(eq(jobs.id, id), lte(jobs.nextAttemptAt, new Date())))
        .for("update", { skipLocked: true });
      if (!job) return;
      let complete = false;
      try {
        if (!isGroupPhoto(job.objectPath, job.groupId) && !isLegacyPhoto(job.objectPath)) {
          // Defense in depth: a bad queued path must never reach storage.
          logger.error({ cleanupId: id }, "Rejected unsafe photo cleanup path");
          complete = true;
        } else {
          const [reference] = await tx.select({ id: catches.id }).from(catches).where(eq(catches.photoPath, job.objectPath)).limit(1);
          if (!reference) {
            // Wait until every signed PUT issued for this path has expired
            // before deleting, so a valid upload is never removed mid-flight.
            if (Date.now() >= job.requestedAt.getTime() + SETTLE_MS) {
              try { await storage.deleteObjectEntityFile(job.objectPath); }
              catch (error) { if (!isMissing(error)) throw error; }
              complete = true;
            }
          }
          // Shared paths stay queued, even if their surviving reference is in another group.
        }
      } catch {
        logger.warn({ cleanupId: id }, "Photo cleanup deferred; durable job will retry");
      }
      if (complete) await tx.delete(jobs).where(eq(jobs.id, id));
      else await tx.update(jobs).set({
        attempts: job.attempts + 1,
        nextAttemptAt: new Date(Date.now() + Math.min(60 * 60_000, 30_000 * 2 ** Math.min(job.attempts, 7))),
      }).where(eq(jobs.id, id));
    });
  }));
  const failed = results.find((result): result is PromiseRejectedResult => result.status === "rejected");
  if (failed) throw failed.reason;
}

export function startPhotoCleanupWorker(): void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try { await processPhotoCleanups(); }
    catch { logger.error("Photo cleanup worker failed; durable jobs will retry"); }
    finally { running = false; }
  };
  void tick();
  setInterval(() => void tick(), 30_000).unref();
}
