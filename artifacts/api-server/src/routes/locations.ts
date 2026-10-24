import { and, asc, eq } from "drizzle-orm";
import { Router, type IRouter } from "express";
import {
  CreateSavedLocationBody,
  CreateSavedLocationResponse,
  DeleteSavedLocationParams,
  ListSavedLocationsResponse,
  UpdateSavedLocationBody,
  UpdateSavedLocationParams,
  UpdateSavedLocationResponse,
} from "@workspace/api-zod";
import { db, fishingSavedLocationsTable } from "@workspace/db";
import { findUserGroup, getSignedInUserId } from "../lib/fishingContext";
import { requireAuth } from "../middlewares/requireAuth";

const router: IRouter = Router();
router.use(requireAuth);

router.get("/locations", async (req, res): Promise<void> => {
  const userId = getSignedInUserId(req);
  const context = userId ? await findUserGroup(userId, req.get("x-fishing-group-id")) : null;
  if (!context) {
    res.status(404).json({ error: "Create or join a fishing group first" });
    return;
  }
  const locations = await db
    .select()
    .from(fishingSavedLocationsTable)
    .where(eq(fishingSavedLocationsTable.groupId, context.group.id))
    .orderBy(asc(fishingSavedLocationsTable.name), asc(fishingSavedLocationsTable.createdAt));
  res.json(ListSavedLocationsResponse.parse(locations.map(serializeLocation)));
});

router.post("/locations", async (req, res): Promise<void> => {
  const parsed = CreateSavedLocationBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const userId = getSignedInUserId(req);
  const context = userId ? await findUserGroup(userId, req.get("x-fishing-group-id")) : null;
  if (!context || !userId) {
    res.status(404).json({ error: "Create or join a fishing group first" });
    return;
  }
  const name = parsed.data.name.trim();
  if (name.length < 2 || name.length > 80) {
    res.status(400).json({ error: "Spot names must be between 2 and 80 characters" });
    return;
  }
  const [location] = await db
    .insert(fishingSavedLocationsTable)
    .values({
      groupId: context.group.id,
      name,
      notes: normalizeNotes(parsed.data.notes),
      icon: parsed.data.icon ?? "pin",
      latitude: parsed.data.latitude,
      longitude: parsed.data.longitude,
      createdByUserId: userId,
    })
    .returning();
  res.status(201).json(CreateSavedLocationResponse.parse(serializeLocation(location)));
});

router.patch("/locations/:locationId", async (req, res): Promise<void> => {
  const params = UpdateSavedLocationParams.safeParse(req.params);
  const parsed = UpdateSavedLocationBody.safeParse(req.body);
  if (!params.success || !parsed.success || Object.keys(parsed.data ?? {}).length === 0) {
    res.status(400).json({ error: "Provide valid location details to update" });
    return;
  }
  const userId = getSignedInUserId(req);
  const context = userId ? await findUserGroup(userId, req.get("x-fishing-group-id")) : null;
  if (!context || !userId) {
    res.status(404).json({ error: "Location not found" });
    return;
  }
  const [existing] = await db
    .select()
    .from(fishingSavedLocationsTable)
    .where(and(eq(fishingSavedLocationsTable.id, params.data.locationId), eq(fishingSavedLocationsTable.groupId, context.group.id)))
    .limit(1);
  if (!existing) {
    res.status(404).json({ error: "Location not found" });
    return;
  }
  if (existing.createdByUserId !== userId && context.membership.role === "member") {
    res.status(403).json({ error: "You can only edit locations you saved" });
    return;
  }
  const name = parsed.data.name?.trim();
  if (name !== undefined && (name.length < 2 || name.length > 80)) {
    res.status(400).json({ error: "Spot names must be between 2 and 80 characters" });
    return;
  }
  const hasLatitude = Object.hasOwn(parsed.data, "latitude");
  const hasLongitude = Object.hasOwn(parsed.data, "longitude");
  if (hasLatitude !== hasLongitude) {
    res.status(400).json({ error: "Latitude and longitude must both be updated together" });
    return;
  }
  const [updated] = await db
    .update(fishingSavedLocationsTable)
    .set({
      ...(name !== undefined ? { name } : {}),
      ...(Object.hasOwn(parsed.data, "notes") ? { notes: normalizeNotes(parsed.data.notes) } : {}),
      ...(parsed.data.icon !== undefined ? { icon: parsed.data.icon } : {}),
      ...(hasLatitude && hasLongitude ? { latitude: parsed.data.latitude!, longitude: parsed.data.longitude! } : {}),
      updatedAt: new Date(),
    })
    .where(eq(fishingSavedLocationsTable.id, existing.id))
    .returning();
  res.json(UpdateSavedLocationResponse.parse(serializeLocation(updated)));
});

router.delete("/locations/:locationId", async (req, res): Promise<void> => {
  const params = DeleteSavedLocationParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const userId = getSignedInUserId(req);
  const context = userId ? await findUserGroup(userId, req.get("x-fishing-group-id")) : null;
  if (!context || !userId) {
    res.status(404).json({ error: "Location not found" });
    return;
  }
  const [existing] = await db
    .select({ id: fishingSavedLocationsTable.id, createdByUserId: fishingSavedLocationsTable.createdByUserId })
    .from(fishingSavedLocationsTable)
    .where(and(eq(fishingSavedLocationsTable.id, params.data.locationId), eq(fishingSavedLocationsTable.groupId, context.group.id)))
    .limit(1);
  if (!existing) {
    res.status(404).json({ error: "Location not found" });
    return;
  }
  if (existing.createdByUserId !== userId && context.membership.role === "member") {
    res.status(403).json({ error: "You can only remove locations you saved" });
    return;
  }
  await db.delete(fishingSavedLocationsTable).where(eq(fishingSavedLocationsTable.id, existing.id));
  res.status(204).end();
});

function normalizeNotes(notes: string | null | undefined): string | null {
  return notes?.trim() || null;
}

function serializeLocation<T extends { createdAt: Date; updatedAt: Date }>(location: T) {
  return { ...location, createdAt: location.createdAt.toISOString(), updatedAt: location.updatedAt.toISOString() };
}

export default router;
