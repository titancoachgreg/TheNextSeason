import { index, integer, jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core";

// No user FK: the profile is removed atomically with creating this durable job.
export const fishingAccountDeletionsTable = pgTable("fishing_account_deletions", {
  userId: text("user_id").primaryKey(),
  photoPaths: jsonb("photo_paths").$type<string[]>().notNull().default([]),
  requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().defaultNow(),
  nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
  identityDeletedAt: timestamp("identity_deleted_at", { withTimezone: true }),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  attempts: integer("attempts").notNull().default(0),
}, table => [index("fishing_account_deletions_pending_idx").on(table.nextAttemptAt)]);
