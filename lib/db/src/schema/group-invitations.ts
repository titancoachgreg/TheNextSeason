import { index, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { fishingGroupsTable } from "./groups";
import { fishingUsersTable } from "./users";
import { groupRoleEnum } from "./group-members";

export const fishingGroupInvitationsTable = pgTable(
  "fishing_group_invitations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    groupId: uuid("group_id").notNull().references(() => fishingGroupsTable.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    role: groupRoleEnum("role").notNull().default("member"),
    invitedByUserId: text("invited_by_user_id").notNull().references(() => fishingUsersTable.id),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    lastSentAt: timestamp("last_sent_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("fishing_group_invitations_group_email_idx").on(table.groupId, table.email)],
);

// Keep delivery attempts separately: resends and failed deliveries also consume
// the email budget, even after an invitation is revoked.
export const fishingInvitationDeliveriesTable = pgTable(
  "fishing_invitation_deliveries",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    groupId: uuid("group_id").notNull().references(() => fishingGroupsTable.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("fishing_invitation_deliveries_group_time_idx").on(table.groupId, table.createdAt)],
);
