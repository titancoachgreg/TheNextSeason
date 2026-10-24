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
}, table => [
  uniqueIndex("fishing_photo_cleanups_object_idx").on(table.groupId, table.objectPath),
  index("fishing_photo_cleanups_due_idx").on(table.nextAttemptAt),
]);
