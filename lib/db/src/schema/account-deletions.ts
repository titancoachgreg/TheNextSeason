import { index, integer, jsonb, pgTable, text, timestamp, uuid, uniqueIndex } from "drizzle-orm/pg-core";

// No user FK: the profile is removed atomically with creating this durable job.
export const fishingAccountDeletionsTable = pgTable("fishing_account_deletions", {
  userId: text("user_id").primaryKey(),
  photoPaths: jsonb("photo_paths").$type<string[]>().notNull().default([]),
  requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().defaultNow(),
  nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
  identityDeletedAt: timestamp("identity_deleted_at", { withTimezone: true }),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  attempts: integer("attempts").notNull().default(0),
  // Random operator reference: alerts never need a Clerk ID, email, or photo path.
  maintenanceId: uuid("maintenance_id").notNull().defaultRandom(),
  consecutiveFailures: integer("consecutive_failures").notNull().default(0),
  firstFailureAt: timestamp("first_failure_at", { withTimezone: true }),
  lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }),
  failureKinds: jsonb("failure_kinds").$type<string[]>().notNull().default([]),
  lastAlertAt: timestamp("last_alert_at", { withTimezone: true }),
  nextAlertAt: timestamp("next_alert_at", { withTimezone: true }).notNull().defaultNow(),
  alertFailures: integer("alert_failures").notNull().default(0),
}, table => [
  index("fishing_account_deletions_pending_idx").on(table.nextAttemptAt),
  uniqueIndex("fishing_account_deletions_maintenance_idx").on(table.maintenanceId),
]);
