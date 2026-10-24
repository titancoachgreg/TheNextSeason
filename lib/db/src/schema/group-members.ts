import { uniqueIndex, timestamp, text, uuid, pgEnum, pgTable } from "drizzle-orm/pg-core";
import { fishingGroupsTable } from "./groups";
import { fishingUsersTable } from "./users";

export const groupRoleEnum = pgEnum("fishing_group_role", ["owner", "admin", "member"]);

export const fishingGroupMembersTable = pgTable(
  "fishing_group_members",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    groupId: uuid("group_id").notNull().references(() => fishingGroupsTable.id),
    userId: text("user_id").notNull().references(() => fishingUsersTable.id),
    role: groupRoleEnum("role").notNull().default("member"),
    joinedAt: timestamp("joined_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("fishing_group_members_group_user_unique").on(table.groupId, table.userId),
    uniqueIndex("fishing_group_members_user_unique").on(table.userId),
  ],
);

export type FishingGroupMember = typeof fishingGroupMembersTable.$inferSelect;
