import { timestamp, text, pgTable } from "drizzle-orm/pg-core";

export const fishingUsersTable = pgTable("fishing_users", {
  id: text("id").primaryKey(),
  displayName: text("display_name").notNull(),
  email: text("email").notNull(),
  imageUrl: text("image_url"),
  timeZone: text("time_zone"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
});

export type FishingUser = typeof fishingUsersTable.$inferSelect;
