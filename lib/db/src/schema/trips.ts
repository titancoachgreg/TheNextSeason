import { timestamp, text, uuid, numeric, pgTable } from "drizzle-orm/pg-core";
import { fishingGroupsTable } from "./groups";
import { fishingUsersTable } from "./users";

export const fishingTripsTable = pgTable("fishing_trips", {
  id: uuid("id").defaultRandom().primaryKey(),
  groupId: uuid("group_id").notNull().references(() => fishingGroupsTable.id),
  name: text("name").notNull(),
  startAt: timestamp("start_at", { withTimezone: true }).notNull(),
  endAt: timestamp("end_at", { withTimezone: true }),
  launchLatitude: numeric("launch_latitude", { precision: 9, scale: 6, mode: "number" }),
  launchLongitude: numeric("launch_longitude", { precision: 9, scale: 6, mode: "number" }),
  notes: text("notes"),
  createdByUserId: text("created_by_user_id").notNull().references(() => fishingUsersTable.id),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export type FishingTrip = typeof fishingTripsTable.$inferSelect;
