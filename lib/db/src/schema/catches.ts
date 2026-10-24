import { sql } from "drizzle-orm";
import {
  check,
  index,
  timestamp,
  text,
  uuid,
  numeric,
  integer,
  boolean,
  pgTable,
} from "drizzle-orm/pg-core";
import { fishingGroupsTable } from "./groups";
import { fishSpeciesTable } from "./species";
import { fishingTripsTable } from "./trips";
import { fishingUsersTable } from "./users";
import { fishingSavedLocationsTable } from "./saved-locations";

export const fishingCatchesTable = pgTable(
  "fishing_catches",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    groupId: uuid("group_id").notNull().references(() => fishingGroupsTable.id),
    speciesId: uuid("species_id").notNull().references(() => fishSpeciesTable.id),
    quantity: integer("quantity").notNull().default(1),
    anglerUserId: text("angler_user_id").notNull().references(() => fishingUsersTable.id),
    tripId: uuid("trip_id").references(() => fishingTripsTable.id),
    savedLocationId: uuid("saved_location_id").references(() => fishingSavedLocationsTable.id, { onDelete: "set null" }),
    caughtAt: timestamp("caught_at", { withTimezone: true }).notNull(),
    latitude: numeric("latitude", { precision: 9, scale: 6, mode: "number" }),
    longitude: numeric("longitude", { precision: 9, scale: 6, mode: "number" }),
    weightGrams: integer("weight_grams"),
    lengthMm: integer("length_mm"),
    girthMm: integer("girth_mm"),
    baitOrLure: text("bait_or_lure"),
    technique: text("technique"),
    notes: text("notes"),
    catchAndRelease: boolean("catch_and_release"),
    photoPath: text("photo_path"),
    createdByUserId: text("created_by_user_id").notNull().references(() => fishingUsersTable.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow().$onUpdate(() => new Date()),
  },
  (table) => [
    check("fishing_catches_quantity_range", sql`${table.quantity} between 1 and 1000`),
    check("fishing_catches_batch_measurements", sql`${table.quantity} = 1 or (${table.weightGrams} is null and ${table.lengthMm} is null and ${table.girthMm} is null)`),
    index("fishing_catches_group_caught_at_idx").on(table.groupId, table.caughtAt),
    index("fishing_catches_species_idx").on(table.speciesId),
    index("fishing_catches_angler_idx").on(table.anglerUserId),
    index("fishing_catches_saved_location_idx").on(table.savedLocationId),
  ],
);

export type FishingCatch = typeof fishingCatchesTable.$inferSelect;
