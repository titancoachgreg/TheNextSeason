import {
  index,
  numeric,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { fishingGroupsTable } from "./groups";
import { fishingUsersTable } from "./users";

export const fishingSavedLocationsTable = pgTable(
  "fishing_saved_locations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    groupId: uuid("group_id").notNull().references(() => fishingGroupsTable.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    notes: text("notes"),
    icon: text("icon", { enum: ["pin", "home", "star", "anchor", "tent"] }).notNull().default("pin"),
    latitude: numeric("latitude", { precision: 9, scale: 6, mode: "number" }).notNull(),
    longitude: numeric("longitude", { precision: 9, scale: 6, mode: "number" }).notNull(),
    createdByUserId: text("created_by_user_id").notNull().references(() => fishingUsersTable.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
  },
  (table) => [
    index("fishing_saved_locations_group_idx").on(table.groupId),
    index("fishing_saved_locations_creator_idx").on(table.createdByUserId),
  ],
);

export type FishingSavedLocation = typeof fishingSavedLocationsTable.$inferSelect;
