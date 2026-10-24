import { clerkClient } from "@clerk/express";
import { and, asc, eq, inArray, isNull, lt, lte, ne, or, sql } from "drizzle-orm";
import {
  db, fishingAccountDeletionsTable as jobs, fishingUsersTable as users,
  fishingGroupsTable as groups, fishingGroupMembersTable as members,
  fishingCatchesTable as catches, fishingTripsTable as trips,
  fishingSavedLocationsTable as spots, fishingGroupInvitationsTable as invitations,
  fishingInvitationDeliveriesTable as deliveries,
} from "@workspace/db";
import { ObjectNotFoundError, ObjectStorageService, objectStorageClient } from "./objectStorage";
import { logger } from "./logger";
import { alertOverdueAccountDeletions, type DeletionFailureKind } from "./accountDeletionOperations";

const storage = new ObjectStorageService();
const UPLOAD_SETTLE_MS = 16 * 60_000; // Existing signed PUT URLs expire after 15 minutes.
const RETENTION_MS = 7 * 24 * 60 * 60_000;

export async function accountDeletionStarted(userId: string): Promise<boolean> {
  const [job] = await db.select({ id: jobs.userId }).from(jobs).where(eq(jobs.userId, userId)).limit(1);
  return Boolean(job);
}

export class OwnedGroupsError extends Error {
  constructor() { super("Transfer ownership or delete every group you own before deleting your account."); }
}

export async function accountHasOwnedGroups(userId: string): Promise<boolean> {
  const [group] = await db.select({ id: groups.id }).from(groups).where(eq(groups.ownerUserId, userId)).limit(1);
  const [membership] = await db.select({ id: members.id }).from(members)
    .where(and(eq(members.userId, userId), eq(members.role, "owner"))).limit(1);
  return Boolean(group || membership);
}

export async function requestAccountDeletion(userId: string, verifiedEmails: string[]) {
  return queueAccountDeletion(userId, verifiedEmails, false);
}

// Called only after signature verification. Clerk's deletion payload contains no
// email addresses and its getUser API can no longer retrieve this identity.
export async function requestExternalAccountDeletion(userId: string) {
  return queueAccountDeletion(userId, [], true);
}

async function queueAccountDeletion(userId: string, verifiedEmails: string[], externallyDeleted: boolean) {
  await db.transaction(async tx => {
    // ensureFishingUser uses the same lock: a concurrent /me cannot recreate a
    // deleted profile using a still-valid, cached Clerk session token.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${userId}, 0))`);
    const [existing] = await tx.select().from(jobs).where(eq(jobs.userId, userId));
    if (existing) {
      if (externallyDeleted && !existing.identityDeletedAt) {
        await tx.update(jobs).set({ identityDeletedAt: new Date(), nextAttemptAt: new Date() }).where(eq(jobs.userId, userId));
      }
      return;
    }
    const [profile] = await tx.select().from(users).where(eq(users.id, userId)).for("update");
    const emails = externallyDeleted && profile ? [profile.email.trim().toLowerCase()] : verifiedEmails;
    const [ownedGroup] = await tx.select({ id: groups.id }).from(groups).where(eq(groups.ownerUserId, userId)).limit(1);
    const [ownerMembership] = await tx.select({ id: members.id }).from(members)
      .where(and(eq(members.userId, userId), eq(members.role, "owner"))).limit(1);
    if (ownedGroup || ownerMembership) {
      if (!externallyDeleted) throw new OwnedGroupsError();
      // Serialize with transfers, leaving, role changes and member removal.
      const ownerMemberships = await tx.select({ groupId: members.groupId }).from(members)
        .where(and(eq(members.userId, userId), eq(members.role, "owner")));
      const owned = await tx.select().from(groups).where(or(
        eq(groups.ownerUserId, userId),
        ownerMemberships.length ? inArray(groups.id, ownerMemberships.map(row => row.groupId)) : undefined,
      )).orderBy(asc(groups.id)).for("update");
      for (const group of owned) {
        // Recheck after acquiring the lock: another request may have transferred.
        if (group.ownerUserId !== userId && group.ownerUserId !== null) continue;
        const survivors = await tx.select().from(members)
          .where(and(eq(members.groupId, group.id), ne(members.userId, userId)))
          .orderBy(sql`case when ${members.role} in ('owner', 'admin') then 0 else 1 end`, asc(members.joinedAt), asc(members.id))
          .for("update");
        const successor = survivors[0];
        await tx.update(groups).set({ ownerUserId: successor?.userId ?? null }).where(eq(groups.id, group.id));
        if (successor) {
          await tx.update(members).set({ role: "owner" }).where(eq(members.id, successor.id));
        } else {
          // Empty groups are retained, but stale invites cannot reclaim them.
          await tx.delete(invitations).where(eq(invitations.groupId, group.id));
        }
      }
    }

    const removedCatches = await tx.delete(catches)
      .where(or(eq(catches.anglerUserId, userId), eq(catches.createdByUserId, userId)))
      .returning({ photoPath: catches.photoPath });
    const personalTrips = await tx.select({ id: trips.id }).from(trips).where(eq(trips.createdByUserId, userId)).for("update");
    if (personalTrips.length) {
      // Preserve other anglers' catches attached to this user's trips.
      await tx.update(catches).set({ tripId: null }).where(inArray(catches.tripId, personalTrips.map(trip => trip.id)));
      await tx.delete(trips).where(eq(trips.createdByUserId, userId));
    }
    await tx.delete(spots).where(eq(spots.createdByUserId, userId));
    await tx.delete(invitations).where(emails.length
      ? or(eq(invitations.invitedByUserId, userId), inArray(invitations.email, emails))
      : eq(invitations.invitedByUserId, userId));
    if (emails.length) await tx.delete(deliveries).where(inArray(deliveries.email, emails));
    await tx.delete(members).where(eq(members.userId, userId));
    await tx.insert(jobs).values({
      userId,
      identityDeletedAt: externallyDeleted ? new Date() : null,
      photoPaths: [...new Set(removedCatches.flatMap(row => row.photoPath ? [row.photoPath] : []))],
    });
    await tx.delete(users).where(eq(users.id, userId));
  });
}

export function isOwnedUpload(path: string, userId: string): boolean {
  const parts = path.split("/");
  return parts.length === 6 && parts[1] === "objects" && parts[2] === "uploads" && parts[4] === userId
    && !path.includes("..") && !path.includes("\\");
}

async function listOwnedUploads(userId: string): Promise<string[]> {
  if (!/^[\w-]+$/.test(userId)) throw new Error("Unexpected identity ID format");
  const privateDir = storage.getPrivateObjectDir().replace(/^\/|\/$/g, "");
  const slash = privateDir.indexOf("/");
  if (slash < 1) throw new Error("Invalid private object directory");
  const bucket = privateDir.slice(0, slash);
  const root = privateDir.slice(slash + 1) + "/";
  const [files] = await objectStorageClient.bucket(bucket).getFiles({
    prefix: `${root}uploads/`,
    matchGlob: `${root}uploads/*/${userId}/*`,
  });
  return files.map(file => `/objects/${file.name.slice(root.length)}`).filter(path => isOwnedUpload(path, userId));
}

function notFound(error: unknown): boolean {
  return error instanceof ObjectNotFoundError || (error as { status?: number; code?: number })?.status === 404
    || (error as { code?: number })?.code === 404;
}

// Exported for targeted integration tests. Providers can fail independently:
// queued paths and the identity tombstone survive restarts until cleanup succeeds.
export async function processAccountDeletions(onlyUserId?: string): Promise<void> {
  const due = await db.select({ id: jobs.userId }).from(jobs)
    .where(and(isNull(jobs.completedAt), lte(jobs.nextAttemptAt, new Date()), onlyUserId ? eq(jobs.userId, onlyUserId) : undefined))
    .orderBy(asc(jobs.nextAttemptAt)).limit(5);
  for (const { id } of due) {
    await db.transaction(async tx => {
      const [job] = await tx.select().from(jobs)
        .where(and(eq(jobs.userId, id), isNull(jobs.completedAt), lte(jobs.nextAttemptAt, new Date())))
        .for("update", { skipLocked: true });
      if (!job) return;
      let identityDeletedAt = job.identityDeletedAt;
      let scanSucceeded = false;
      let candidates = job.photoPaths;
      const failureKinds: DeletionFailureKind[] = [];
      try {
        candidates = [...new Set([...candidates, ...await listOwnedUploads(id)])];
        scanSucceeded = true;
      } catch {
        failureKinds.push("photo_scan");
        logger.warn("Account photo scan deferred; deletion will retry");
      }
      const remaining: string[] = [];
      for (const path of candidates) {
        if (!path.startsWith("/objects/uploads/") || path.includes("..") || path.includes("\\")) {
          failureKinds.push("invalid_photo_path");
          remaining.push(path);
          continue;
        }
        try {
          if (isOwnedUpload(path, id)) {
            // An uploaded photo may also have been reused on another catch.
            // Delete the user's bytes, not that other angler's catch record.
            await tx.update(catches).set({ photoPath: null, updatedAt: new Date() }).where(eq(catches.photoPath, path));
          } else {
            const [reference] = await tx.select({ id: catches.id }).from(catches).where(eq(catches.photoPath, path)).limit(1);
            if (reference) continue; // A different user's shared photo is still in use.
          }
          await storage.deleteObjectEntityFile(path);
        } catch (error) {
          if (!notFound(error)) {
            remaining.push(path);
            failureKinds.push("photo_removal");
          }
        }
      }
      if (!identityDeletedAt) {
        try {
          await clerkClient.users.deleteUser(id);
          identityDeletedAt = new Date();
        } catch (error) {
          if (notFound(error)) identityDeletedAt = new Date();
          else {
            failureKinds.push("identity_provider");
            logger.warn("Account sign-in removal deferred; deletion will retry");
          }
        }
      }
      const now = new Date();
      const settled = now.getTime() >= job.requestedAt.getTime() + UPLOAD_SETTLE_MS;
      const completed = Boolean(identityDeletedAt && scanSucceeded && remaining.length === 0 && settled);
      const failed = failureKinds.length > 0;
      await tx.update(jobs).set({
        photoPaths: remaining, identityDeletedAt, completedAt: completed ? now : null,
        attempts: job.attempts + 1,
        lastAttemptAt: now,
        consecutiveFailures: failed ? job.consecutiveFailures + 1 : 0,
        firstFailureAt: failed ? job.firstFailureAt ?? now : null,
        failureKinds: [...new Set(failureKinds)],
        ...(!failed || job.consecutiveFailures === 0
          ? { nextAlertAt: now, alertFailures: 0 } : {}),
        // Successful passes waiting only for expiry must not grow failure backoff.
        nextAttemptAt: new Date(!failed && !completed
          ? Math.max(now.getTime() + 30_000, job.requestedAt.getTime() + UPLOAD_SETTLE_MS)
          : now.getTime() + Math.min(60 * 60_000, 30_000 * 2 ** Math.min(job.consecutiveFailures, 7))),
      }).where(eq(jobs.userId, id));
    });
  }
  // Short-lived tombstones block cached sessions without retaining profile data.
  await db.delete(jobs).where(and(lt(jobs.completedAt, new Date(Date.now() - RETENTION_MS)), onlyUserId ? eq(jobs.userId, onlyUserId) : undefined));
}

export function startAccountDeletionWorker() {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      try { await processAccountDeletions(); }
      catch { logger.error("Account deletion worker failed; queued cleanup will retry"); }
      await alertOverdueAccountDeletions();
    }
    catch { logger.error("Account deletion monitor failed; overdue checks will retry"); }
    finally { running = false; }
  };
  void tick();
  const timer = setInterval(() => void tick(), 30_000);
  timer.unref();
}
