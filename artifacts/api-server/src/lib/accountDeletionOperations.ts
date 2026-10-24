import { and, asc, eq, gt, gte, isNull, lte } from "drizzle-orm";
import { db, fishingAccountDeletionsTable as jobs } from "@workspace/db";
import { logger } from "./logger";
import { sendAccountDeletionAlert } from "./accountDeletionAlert";

export const OVERDUE_AFTER_MS = 30 * 60_000;
export const MIN_FAILURES = 3;
const REMINDER_MS = 24 * 60 * 60_000;
type Job = typeof jobs.$inferSelect;

export function isDeletionOverdue(job: Pick<Job, "completedAt" | "consecutiveFailures" | "firstFailureAt">, now = new Date()) {
  return !job.completedAt && job.consecutiveFailures >= MIN_FAILURES && Boolean(
    job.firstFailureAt && now.getTime() - job.firstFailureAt.getTime() >= OVERDUE_AFTER_MS,
  );
}

function overdueWhere(now: Date) {
  return and(isNull(jobs.completedAt), gte(jobs.consecutiveFailures, MIN_FAILURES),
    lte(jobs.firstFailureAt, new Date(now.getTime() - OVERDUE_AFTER_MS)));
}

// Strict allowlist: never persist or send raw provider errors.
export const FAILURE_KINDS = ["identity_provider", "photo_scan", "photo_removal", "invalid_photo_path"] as const;
export type DeletionFailureKind = typeof FAILURE_KINDS[number];
export function safeFailureKinds(kinds: string[]) {
  return FAILURE_KINDS.filter(kind => kinds.includes(kind));
}

export function deletionDiagnostic(job: Job, now = new Date()) {
  return {
    reference: job.maintenanceId,
    status: job.completedAt ? "completed" : isDeletionOverdue(job, now) ? "overdue"
      : job.consecutiveFailures > 0 ? "retrying_failure" : job.lastAttemptAt ? "waiting_for_upload_expiry" : "queued",
    requestedAt: job.requestedAt,
    lastAttemptAt: job.lastAttemptAt,
    nextAttemptAt: job.nextAttemptAt,
    consecutiveFailures: job.consecutiveFailures,
    firstFailureAt: job.firstFailureAt,
    failureKinds: safeFailureKinds(job.failureKinds),
    remainingPhotoCount: job.photoPaths.length,
    identityDeletionPending: !job.identityDeletedAt,
    lastAlertAt: job.lastAlertAt,
    nextAlertAt: job.nextAlertAt,
    alertFailures: job.alertFailures,
  };
}

// Infrastructure-only maintenance; deliberately not mounted in Express.
export async function listDeletionDiagnostics(afterReference?: string) {
  const rows = await db.select().from(jobs)
    .where(and(isNull(jobs.completedAt), afterReference ? gt(jobs.maintenanceId, afterReference) : undefined))
    .orderBy(asc(jobs.maintenanceId)).limit(100);
  return { jobs: rows.map(row => deletionDiagnostic(row)), nextCursor: rows.length === 100 ? rows[99].maintenanceId : null };
}

export async function retryAccountDeletion(reference: string) {
  // Update takes the same row lock as the worker. Never reset failure/alert
  // history or the settlement clock, and never insert a profile or a new job.
  const updated = await db.update(jobs).set({ nextAttemptAt: new Date() })
    .where(and(eq(jobs.maintenanceId, reference), isNull(jobs.completedAt)))
    .returning({ reference: jobs.maintenanceId });
  return updated.length > 0;
}

export async function alertOverdueAccountDeletions(onlyReference?: string) {
  const now = new Date();
  const due = await db.select({ reference: jobs.maintenanceId }).from(jobs)
    .where(and(overdueWhere(now), lte(jobs.nextAlertAt, now),
      onlyReference ? eq(jobs.maintenanceId, onlyReference) : undefined))
    .orderBy(asc(jobs.nextAlertAt)).limit(5);
  for (const { reference } of due) {
    await db.transaction(async tx => {
      const [job] = await tx.select().from(jobs)
        .where(and(eq(jobs.maintenanceId, reference), overdueWhere(now), lte(jobs.nextAlertAt, now)))
        .for("update", { skipLocked: true });
      if (!job) return;
      logger.error({ event: "account_deletion_overdue", ...deletionDiagnostic(job, now) },
        "Account cleanup needs operator attention; see docs/account-deletion-operations.md");
      try {
        await sendAccountDeletionAlert(deletionDiagnostic(job, now));
        await tx.update(jobs).set({
          lastAlertAt: now, nextAlertAt: new Date(now.getTime() + REMINDER_MS), alertFailures: 0,
        }).where(eq(jobs.userId, job.userId));
      } catch {
        // Persist delivery backoff across restarts; no provider response bodies,
        // mailbox addresses or credentials in logs.
        await tx.update(jobs).set({
          alertFailures: job.alertFailures + 1,
          nextAlertAt: new Date(now.getTime() + Math.min(60 * 60_000, 60_000 * 2 ** Math.min(job.alertFailures, 6))),
        }).where(eq(jobs.userId, job.userId));
        logger.error({ event: "account_deletion_alert_delivery_failed", reference },
          "Cleanup alert email failed; reconnect Gmail or check its send permission. Delivery will retry.");
      }
    });
  }
}
