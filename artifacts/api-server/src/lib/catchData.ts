import { and, eq } from "drizzle-orm";
import { db, fishingCatchesTable, fishingGroupMembersTable, fishingGroupsTable, fishingUsersTable, fishSpeciesTable, fishingSavedLocationsTable } from "@workspace/db";
import { gramsToPounds, millimetersToInches } from "./measurements";

export async function getCatchForGroup(groupId: string, catchId: string) {
  const [row] = await db
    .select({
      id: fishingCatchesTable.id,
      quantity: fishingCatchesTable.quantity,
      speciesId: fishingCatchesTable.speciesId,
      speciesName: fishSpeciesTable.name,
      anglerUserId: fishingCatchesTable.anglerUserId,
      anglerName: fishingUsersTable.displayName,
      createdByUserId: fishingCatchesTable.createdByUserId,
      caughtAt: fishingCatchesTable.caughtAt,
      latitude: fishingCatchesTable.latitude,
      longitude: fishingCatchesTable.longitude,
      savedLocationId: fishingCatchesTable.savedLocationId,
      savedLocationName: fishingSavedLocationsTable.name,
      weightGrams: fishingCatchesTable.weightGrams,
      lengthMm: fishingCatchesTable.lengthMm,
      girthMm: fishingCatchesTable.girthMm,
      baitOrLure: fishingCatchesTable.baitOrLure,
      technique: fishingCatchesTable.technique,
      notes: fishingCatchesTable.notes,
      catchAndRelease: fishingCatchesTable.catchAndRelease,
      photoPath: fishingCatchesTable.photoPath,
      createdAt: fishingCatchesTable.createdAt,
      updatedAt: fishingCatchesTable.updatedAt,
    })
    .from(fishingCatchesTable)
    .innerJoin(fishSpeciesTable, eq(fishSpeciesTable.id, fishingCatchesTable.speciesId))
    .innerJoin(fishingUsersTable, eq(fishingUsersTable.id, fishingCatchesTable.anglerUserId))
    .leftJoin(fishingSavedLocationsTable, eq(fishingSavedLocationsTable.id, fishingCatchesTable.savedLocationId))
    .where(and(eq(fishingCatchesTable.groupId, groupId), eq(fishingCatchesTable.id, catchId)))
    .limit(1);

  return row ? toCatchResponse(row) : null;
}

export async function getCatchForPhotoPath(photoPath: string) {
  const [row] = await db
    .select({
      catchId: fishingCatchesTable.id,
      groupId: fishingCatchesTable.groupId,
    })
    .from(fishingCatchesTable)
    .innerJoin(fishingGroupsTable, eq(fishingGroupsTable.id, fishingCatchesTable.groupId))
    .where(eq(fishingCatchesTable.photoPath, photoPath))
    .limit(1);
  return row ?? null;
}

export function toCatchResponse(row: {
  id: string;
  quantity: number;
  speciesId: string;
  speciesName: string;
  anglerUserId: string;
  anglerName: string;
  createdByUserId: string;
  caughtAt: Date;
  latitude: number | null;
  longitude: number | null;
  savedLocationId: string | null;
  savedLocationName: string | null;
  weightGrams: number | null;
  lengthMm: number | null;
  girthMm: number | null;
  baitOrLure: string | null;
  technique: string | null;
  notes: string | null;
  catchAndRelease: boolean | null;
  photoPath: string | null;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: row.id,
    quantity: row.quantity,
    speciesId: row.speciesId,
    speciesName: row.speciesName,
    anglerUserId: row.anglerUserId,
    anglerName: row.anglerName,
    createdByUserId: row.createdByUserId,
    caughtAt: row.caughtAt,
    latitude: row.latitude,
    longitude: row.longitude,
    savedLocationId: row.savedLocationId,
    savedLocationName: row.savedLocationName,
    weightLb: gramsToPounds(row.weightGrams),
    lengthIn: millimetersToInches(row.lengthMm),
    girthIn: millimetersToInches(row.girthMm),
    baitOrLure: row.baitOrLure,
    technique: row.technique,
    notes: row.notes,
    catchAndRelease: row.catchAndRelease,
    photoPath: row.photoPath,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
