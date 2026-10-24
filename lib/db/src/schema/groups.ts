import { uniqueIndex, timestamp, text, uuid, pgTable } from "drizzle-orm/pg-core";
import { fishingUsersTable } from "./users";

export const fishingGroupsTable = pgTable(
  "fishing_groups",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    name: text("name").notNull(),
    inviteCode: text("invite_code").notNull(),
    // Null only when an externally deleted owner had no surviving members.
    // Keep the group; never grant ownership to a new invite-code holder.
    ownerUserId: text("owner_user_id").references(() => fishingUsersTable.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex("fishing_groups_invite_code_unique").on(table.inviteCode)],
);

export type FishingGroup = typeof fishingGroupsTable.$inferSelect;
