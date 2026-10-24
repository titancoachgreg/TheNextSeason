import { and, asc, eq } from "drizzle-orm";
import { Router, type IRouter } from "express";
import { ExportGroupBackupQueryParams, ExportGroupBackupResponse } from "@workspace/api-zod";
import {
  db, fishingGroupsTable, fishingGroupMembersTable, fishingCatchesTable,
  fishingSavedLocationsTable, fishingUsersTable, fishSpeciesTable,
} from "@workspace/db";
import { getSignedInUserId } from "../lib/fishingContext";
import { toCatchResponse } from "../lib/catchData";

// Mounted behind workspace's requireAuth middleware.
const router: IRouter = Router();

router.get("/groups/current/backup", async (req, res): Promise<void> => {
  res.set("Cache-Control", "private, no-store");
  const parsed = ExportGroupBackupQueryParams.safeParse(req.query);
  if (!parsed.success || req.get("x-fishing-group-id") !== parsed.data.groupId) {
    res.status(400).json({ error: "The selected group changed. Reload settings before downloading a backup." });
    return;
  }
  const userId = getSignedInUserId(req)!;
  const groupId = parsed.data.groupId;
  const result = await db.transaction(async tx => {
    // Same group-first lock order as deletion and ownership changes. Keep access
    // authorized for the entire snapshot, including concurrent owner transfers.
    const [group] = await tx.select().from(fishingGroupsTable)
      .where(eq(fishingGroupsTable.id, groupId)).for("share");
    if (!group) return { status: 404 as const };
    const [membership] = await tx.select().from(fishingGroupMembersTable)
      .where(and(eq(fishingGroupMembersTable.groupId, groupId), eq(fishingGroupMembersTable.userId, userId))).for("share");
    if (!membership) return { status: 404 as const };
    if (membership.role !== "owner" || group.ownerUserId !== userId) return { status: 403 as const };
    const catches = await tx.select({
      record: fishingCatchesTable,
      speciesName: fishSpeciesTable.name,
      anglerName: fishingUsersTable.displayName,
      savedLocationName: fishingSavedLocationsTable.name,
    }).from(fishingCatchesTable)
      .innerJoin(fishSpeciesTable, eq(fishSpeciesTable.id, fishingCatchesTable.speciesId))
      .innerJoin(fishingUsersTable, eq(fishingUsersTable.id, fishingCatchesTable.anglerUserId))
      .leftJoin(fishingSavedLocationsTable, eq(fishingSavedLocationsTable.id, fishingCatchesTable.savedLocationId))
      .where(eq(fishingCatchesTable.groupId, groupId))
      .orderBy(asc(fishingCatchesTable.caughtAt), asc(fishingCatchesTable.id));
    const savedLocations = await tx.select().from(fishingSavedLocationsTable)
      .where(eq(fishingSavedLocationsTable.groupId, groupId))
      .orderBy(asc(fishingSavedLocationsTable.createdAt), asc(fishingSavedLocationsTable.id));
    return {
      status: 200 as const,
      backup: ExportGroupBackupResponse.parse({
        schemaVersion: 1,
        exportedAt: new Date(),
        group: { id: group.id, name: group.name, createdAt: group.createdAt },
        catches: catches.map(({ record, speciesName, anglerName, savedLocationName }) => ({
          ...toCatchResponse({ ...record, speciesName, anglerName, savedLocationName }),
          groupId: record.groupId,
          tripId: record.tripId,
          weightGrams: record.weightGrams,
          lengthMm: record.lengthMm,
          girthMm: record.girthMm,
        })),
        savedLocations,
      }),
    };
  }, { isolationLevel: "repeatable read" });
  if (result.status !== 200) {
    res.status(result.status).json({ error: result.status === 403 ? "Only the group owner can download a backup" : "Group not found" });
    return;
  }
  res.set("Content-Disposition", `attachment; filename="fishing-group-${groupId}-backup.json"`);
  res.json(result.backup);
});

export default router;
