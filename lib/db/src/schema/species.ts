import { uniqueIndex, timestamp, text, uuid, boolean, pgTable } from "drizzle-orm/pg-core";

export const fishSpeciesTable = pgTable(
  "fish_species",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    active: boolean("active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [uniqueIndex("fish_species_slug_unique").on(table.slug)],
);

export type FishSpecies = typeof fishSpeciesTable.$inferSelect;
