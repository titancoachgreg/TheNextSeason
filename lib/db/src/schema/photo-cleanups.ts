import { index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

// No group FK: cleanup must survive deletion of the group itself.
export const fishingPhotoCleanupsTable = pgTable("fishing_photo_cleanups", {
  id: uuid("id").defaultRandom().primaryKey(),
  groupId: uuid("group_id").notNull(),
  // Empty path denotes a deleted-group prefix scan, including unfinished uploads.
  objectPath: text("object_path").notNull(),
  requestedAt: timestamp("requested_at", { withTimezone: true }).notNull().defaultNow(),
  nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
  attempts: integer("attempts").notNull().default(0),
  // Group-prefix scans persist one provider page at a time, including the
  // timing and lease state needed to resume and run a post-expiry pass.
  listingCursor: text("listing_cursor"),
  scanStartedAt: timestamp("scan_started_at", { withTimezone: true }),
  scanCompletedAt: timestamp("scan_completed_at", { withTimezone: true }),
  scanLeaseId: uuid("scan_lease_id"),
}, table => [
  uniqueIndex("fishing_photo_cleanups_object_idx").on(table.groupId, table.objectPath),
  index("fishing_photo_cleanups_due_idx").on(table.nextAttemptAt),
]);
