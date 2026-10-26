import { and, count, desc, eq, gte, ilike, lte, or, sql } from "drizzle-orm";
import { Router, type IRouter } from "express";
import {
  CreateCatchBody,
  CreateCatchResponse,
  SplitCatchBatchBody,
  SplitCatchBatchParams,
  SplitCatchBatchResponse,
  DeleteCatchParams,
  GetCatchParams,
  GetCatchResponse,
  ListCatchesQueryParams,
  ListCatchesResponse,
  UpdateCatchBody,
  UpdateCatchParams,
  UpdateCatchResponse,
} from "@workspace/api-zod";
import {
  db,
  fishSpeciesTable,
  fishingCatchesTable,
  fishingGroupMembersTable,
  fishingSavedLocationsTable,
  fishingUsersTable,
} from "@workspace/db";
import { getCatchForGroup } from "../lib/catchData";
import { ensureFishingUser, findUserGroup, getSignedInUserId } from "../lib/fishingContext";
import { gramsToPounds, inchesToMillimeters, millimetersToInches, poundsToGrams, validCoordinatePair } from "../lib/measurements";
import { requireAuth } from "../middlewares/requireAuth";
import { PhotoUnavailableError, preparePhotoAttachment, queuePhotoCleanup } from "../lib/photoCleanup";
import { makeTimeFilter, resolveTimeZone, timeFilterError, type TimeOfDay } from "../lib/timeOfDayFilter";

const router: IRouter = Router();
router.use(requireAuth);

router.get("/catches", async (req, res): Promise<void> => {
  const from = parseCatchTimestamp(req.query.from, "from");
  if (from.error) {
    res.status(400).json({ error: from.error });
    return;
  }
  const to = parseCatchTimestamp(req.query.to, "to");
  if (to.error) {
    res.status(400).json({ error: to.error });
    return;
  }
  const params = ListCatchesQueryParams.safeParse({
    ...req.query,
    ...(from.date ? { from: from.date } : {}),
    ...(to.date ? { to: to.date } : {}),
  });
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const timeError = timeFilterError(params.data.timeOfDay as TimeOfDay | undefined, params.data.startTime, params.data.endTime);
  if (timeError) {
    res.status(400).json({ error: timeError });
    return;
  }
  if (params.data.onDate && (params.data.from || params.data.to)) {
    res.status(400).json({ error: "Use either a local calendar date or timestamp bounds, not both." });
    return;
  }
  if (params.data.onDate && !isCalendarDate(params.data.onDate)) {
    res.status(400).json({ error: "Choose a valid local calendar date." });
    return;
  }
  const userId = getSignedInUserId(req);
  if (!userId) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }
  const context = await findUserGroup(userId, req.get("x-fishing-group-id"));
  if (!context) {
    res.status(404).json({ error: "Create or join a fishing group first" });
    return;
  }
  const hasTimeFilter = !!(params.data.timeOfDay || params.data.startTime || params.data.endTime);
  const dateTimeZone = params.data.onDate ? await resolveTimeZone(userId) : undefined;
  const filterTimeZone = hasTimeFilter ? await resolveTimeZone(userId, params.data.timeZone) : undefined;
  if ((params.data.onDate && !dateTimeZone) || (hasTimeFilter && !filterTimeZone)) {
    res.status(400).json({ error: "Your saved time zone is invalid. Update it in account settings." });
    return;
  }

  const filters = [eq(fishingCatchesTable.groupId, context.group.id)];
  if (params.data.speciesId) filters.push(eq(fishingCatchesTable.speciesId, params.data.speciesId));
  if (params.data.anglerUserId) filters.push(eq(fishingCatchesTable.anglerUserId, params.data.anglerUserId));
  if (params.data.savedLocationId) filters.push(eq(fishingCatchesTable.savedLocationId, params.data.savedLocationId));
  if (params.data.from) filters.push(gte(fishingCatchesTable.caughtAt, toDate(params.data.from)));
  if (params.data.to) filters.push(lte(fishingCatchesTable.caughtAt, toDate(params.data.to)));
  if (params.data.onDate) {
    filters.push(sql`${fishingCatchesTable.caughtAt} >= (${params.data.onDate}::date::timestamp at time zone ${dateTimeZone})`);
    filters.push(sql`${fishingCatchesTable.caughtAt} < ((${params.data.onDate}::date + 1)::timestamp at time zone ${dateTimeZone})`);
  }
  const timeFilter = filterTimeZone
    ? makeTimeFilter(filterTimeZone, params.data.timeOfDay as TimeOfDay | undefined, params.data.startTime, params.data.endTime)
    : undefined;
  if (timeFilter) filters.push(timeFilter);
  const search = params.data.search?.trim();
  if (search) {
    const pattern = `%${search.replace(/[\\%_]/g, "\\$&")}%`;
    filters.push(or(
      ilike(fishSpeciesTable.name, pattern),
      ilike(fishingUsersTable.displayName, pattern),
      ilike(fishingCatchesTable.notes, pattern),
      ilike(fishingSavedLocationsTable.name, pattern),
    )!);
  }
  const where = and(...filters);

  const [countResult] = await db
    .select({
      total: count(),
      totalFish: sql<number>`coalesce(sum(${fishingCatchesTable.quantity}), 0)::integer`,
    })
    .from(fishingCatchesTable)
    .innerJoin(fishSpeciesTable, eq(fishSpeciesTable.id, fishingCatchesTable.speciesId))
    .innerJoin(fishingUsersTable, eq(fishingUsersTable.id, fishingCatchesTable.anglerUserId))
    .leftJoin(fishingSavedLocationsTable, eq(fishingSavedLocationsTable.id, fishingCatchesTable.savedLocationId))
    .where(where);
  const rows = await db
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
    .where(where)
    .orderBy(
      desc(fishingCatchesTable.caughtAt),
      desc(fishingCatchesTable.createdAt),
      desc(fishingCatchesTable.id),
    )
    .limit(params.data.limit ?? 100)
    .offset(params.data.offset ?? 0);

  res.json(
    ListCatchesResponse.parse({
      catches: rows.map((row) => ({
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
      })),
      total: countResult?.total ?? 0,
      totalFish: countResult?.totalFish ?? 0,
    }),
  );
});

router.post("/catches", async (req, res): Promise<void> => {
  const caughtAt = parseCatchTimestamp(req.body?.caughtAt, "caughtAt");
  if (caughtAt.error) {
    res.status(400).json({ error: caughtAt.error });
    return;
  }
  const parsed = CreateCatchBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const currentUser = await ensureFishingUser(req);
  const userId = getSignedInUserId(req);
  if (!currentUser || !userId) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }
  const context = await findUserGroup(userId, req.get("x-fishing-group-id"));
  if (!context) {
    res.status(404).json({ error: "Create or join a fishing group first" });
    return;
  }
  const body = parsed.data;
  if (!caughtAt.date) {
    res.status(400).json({ error: "Invalid 'caughtAt' timestamp. Use an RFC 3339 date-time with a valid date and time." });
    return;
  }
  const caughtAtDate = caughtAt.date;
  if ((body.quantity ?? 1) > 1 && [body.weightLb, body.lengthIn, body.girthIn].some(value => value != null)) {
    res.status(400).json({ error: "For multiple fish, leave individual measurements blank or log each measured fish separately." });
    return;
  }
  if (!validCoordinatePair(body.latitude, body.longitude)) {
    res.status(400).json({ error: "Latitude and longitude must both be set or both be blank" });
    return;
  }
  if (!validPhotoPath(body.photoPath)) {
    res.status(400).json({ error: "Photo path is invalid" });
    return;
  }
  if (!(await isActiveSpecies(body.speciesId))) {
    res.status(400).json({ error: "Species is not available" });
    return;
  }
  if (!(await isGroupAngler(context.group.id, body.anglerUserId))) {
    res.status(400).json({ error: "Angler must be a member of this group" });
    return;
  }
  if (body.savedLocationId && !(await isSavedLocationInGroup(context.group.id, body.savedLocationId))) {
    res.status(400).json({ error: "Saved spot must belong to this group" });
    return;
  }

  let saved: { id: string } | undefined;
  try {
    [saved] = await db.transaction(async tx => {
      await preparePhotoAttachment(tx, body.photoPath, context.group.id);
      return tx
    .insert(fishingCatchesTable)
    .values({
      groupId: context.group.id,
      speciesId: body.speciesId,
      quantity: body.quantity ?? 1,
      anglerUserId: body.anglerUserId,
      caughtAt: caughtAtDate,
      latitude: body.latitude ?? null,
      longitude: body.longitude ?? null,
      savedLocationId: body.savedLocationId ?? null,
      weightGrams: poundsToGrams(body.weightLb),
      lengthMm: inchesToMillimeters(body.lengthIn),
      girthMm: inchesToMillimeters(body.girthIn),
      baitOrLure: body.baitOrLure ?? null,
      technique: body.technique ?? null,
      notes: body.notes ?? null,
      catchAndRelease: body.catchAndRelease ?? null,
      photoPath: body.photoPath ?? null,
      createdByUserId: userId,
    })
    .returning({ id: fishingCatchesTable.id });
    });
  } catch (error) {
    if (!(error instanceof PhotoUnavailableError)) throw error;
    res.status(400).json({ error: error.message });
    return;
  }
  const record = saved ? await getCatchForGroup(context.group.id, saved.id) : null;
  if (!record) {
    res.status(500).json({ error: "Could not read the saved catch" });
    return;
  }
  res.status(201).json(CreateCatchResponse.parse(record));
});

router.get("/catches/:catchId", async (req, res): Promise<void> => {
  const params = GetCatchParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const userId = getSignedInUserId(req);
  const context = userId ? await findUserGroup(userId, req.get("x-fishing-group-id")) : null;
  if (!context) {
    res.status(404).json({ error: "Catch not found" });
    return;
  }
  const record = await getCatchForGroup(context.group.id, params.data.catchId);
  if (!record) {
    res.status(404).json({ error: "Catch not found" });
    return;
  }
  res.json(GetCatchResponse.parse(record));
});

router.post("/catches/:catchId/split", async (req, res): Promise<void> => {
  const params = SplitCatchBatchParams.safeParse(req.params);
  const parsed = SplitCatchBatchBody.safeParse(req.body);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const userId = getSignedInUserId(req);
  const context = userId ? await findUserGroup(userId, req.get("x-fishing-group-id")) : null;
  if (!context || !userId) {
    res.status(404).json({ error: "Catch not found" });
    return;
  }

  const result = await db.transaction(async tx => {
    const [batch] = await tx.select().from(fishingCatchesTable)
      .where(and(
        eq(fishingCatchesTable.id, params.data.catchId),
        eq(fishingCatchesTable.groupId, context.group.id),
      ))
      .for("update")
      .limit(1);
    if (!batch) return { status: "notFound" as const };
    if (batch.createdByUserId !== userId && context.membership.role === "member") {
      return { status: "forbidden" as const };
    }
    if (batch.quantity <= 1) {
      return { status: "notBatch" as const };
    }
    if (parsed.data.fish.length > batch.quantity) {
      return { status: "tooMany" as const };
    }

    const remainingQuantity = batch.quantity - parsed.data.fish.length;
    const now = new Date();
    const ids = await tx.insert(fishingCatchesTable).values(parsed.data.fish.map(fish => ({
      groupId: batch.groupId,
      speciesId: batch.speciesId,
      quantity: 1,
      anglerUserId: batch.anglerUserId,
      tripId: batch.tripId,
      savedLocationId: batch.savedLocationId,
      caughtAt: batch.caughtAt,
      latitude: batch.latitude,
      longitude: batch.longitude,
      weightGrams: poundsToGrams(fish.weightLb),
      lengthMm: inchesToMillimeters(fish.lengthIn),
      girthMm: inchesToMillimeters(fish.girthIn),
      baitOrLure: batch.baitOrLure,
      technique: batch.technique,
      notes: batch.notes,
      catchAndRelease: batch.catchAndRelease,
      photoPath: batch.photoPath,
      createdByUserId: userId,
    }))).returning({ id: fishingCatchesTable.id });

    if (remainingQuantity > 0) {
      await tx.update(fishingCatchesTable)
        .set({ quantity: remainingQuantity, updatedAt: now })
        .where(eq(fishingCatchesTable.id, batch.id));
    } else {
      const removed = await tx.delete(fishingCatchesTable)
        .where(eq(fishingCatchesTable.id, batch.id))
        .returning({ photoPath: fishingCatchesTable.photoPath });
      await queuePhotoCleanup(tx, context.group.id, removed.map(row => row.photoPath));
    }
    return { status: "success" as const, ids: ids.map(row => row.id), remainingQuantity };
  });

  if (result.status === "notFound") {
    res.status(404).json({ error: "Catch not found" });
    return;
  }
  if (result.status === "forbidden") {
    res.status(403).json({ error: "You can only split catches you recorded" });
    return;
  }
  if (result.status === "notBatch") {
    res.status(400).json({ error: "Only catch batches can be split" });
    return;
  }
  if (result.status === "tooMany") {
    res.status(400).json({ error: "You can’t split more fish than this batch contains." });
    return;
  }

  const splitCatches = await Promise.all(result.ids.map(catchId => getCatchForGroup(context.group.id, catchId)));
  if (splitCatches.some(record => !record)) {
    res.status(500).json({ error: "Could not read the split catches" });
    return;
  }
  res.json(SplitCatchBatchResponse.parse({
    splitCatches,
    remainingQuantity: result.remainingQuantity,
  }));
});

router.patch("/catches/:catchId", async (req, res): Promise<void> => {
  const params = UpdateCatchParams.safeParse(req.params);
  const hasCaughtAt = req.body !== null && typeof req.body === "object" && hasField(req.body, "caughtAt");
  let caughtAt: ReturnType<typeof parseCatchTimestamp> = {};
  if (hasCaughtAt) caughtAt = parseCatchTimestamp(req.body.caughtAt, "caughtAt");
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  if (caughtAt.error) {
    res.status(400).json({ error: caughtAt.error });
    return;
  }
  const parsed = UpdateCatchBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const userId = getSignedInUserId(req);
  const context = userId ? await findUserGroup(userId, req.get("x-fishing-group-id")) : null;
  if (!context || !userId) {
    res.status(404).json({ error: "Catch not found" });
    return;
  }
  const [existing] = await db
    .select()
    .from(fishingCatchesTable)
    .where(and(eq(fishingCatchesTable.id, params.data.catchId), eq(fishingCatchesTable.groupId, context.group.id)))
    .limit(1);
  if (!existing) {
    res.status(404).json({ error: "Catch not found" });
    return;
  }
  if (existing.createdByUserId !== userId && context.membership.role === "member") {
    res.status(403).json({ error: "You can only edit catches you recorded" });
    return;
  }
  const body = parsed.data;
  const quantity = body.quantity ?? existing.quantity;
  const measurements = [
    body.weightLb !== undefined ? body.weightLb : existing.weightGrams,
    body.lengthIn !== undefined ? body.lengthIn : existing.lengthMm,
    body.girthIn !== undefined ? body.girthIn : existing.girthMm,
  ];
  if (quantity > 1 && measurements.some(value => value != null)) {
    res.status(400).json({ error: "For multiple fish, clear individual measurements or log each measured fish separately." });
    return;
  }
  const latitude = hasField(body, "latitude") ? body.latitude : existing.latitude;
  const longitude = hasField(body, "longitude") ? body.longitude : existing.longitude;
  if (!validCoordinatePair(latitude, longitude)) {
    res.status(400).json({ error: "Latitude and longitude must both be set or both be blank" });
    return;
  }
  if (hasField(body, "speciesId") && body.speciesId && !(await isActiveSpecies(body.speciesId))) {
    res.status(400).json({ error: "Species is not available" });
    return;
  }
  if (hasField(body, "anglerUserId") && body.anglerUserId && !(await isGroupAngler(context.group.id, body.anglerUserId))) {
    res.status(400).json({ error: "Angler must be a member of this group" });
    return;
  }
  if (hasField(body, "photoPath") && !validPhotoPath(body.photoPath)) {
    res.status(400).json({ error: "Photo path is invalid" });
    return;
  }
  if (body.savedLocationId && !(await isSavedLocationInGroup(context.group.id, body.savedLocationId))) {
    res.status(400).json({ error: "Saved spot must belong to this group" });
    return;
  }

  const update: Partial<typeof fishingCatchesTable.$inferInsert> = {
    updatedAt: new Date(),
  };
  if (body.quantity !== undefined) update.quantity = body.quantity;
  if (hasField(body, "speciesId") && body.speciesId !== undefined) update.speciesId = body.speciesId;
  if (hasField(body, "anglerUserId") && body.anglerUserId !== undefined) update.anglerUserId = body.anglerUserId;
  if (hasField(body, "caughtAt") && body.caughtAt !== undefined) {
    if (!caughtAt.date) {
      res.status(400).json({ error: "Invalid 'caughtAt' timestamp. Use an RFC 3339 date-time with a valid date and time." });
      return;
    }
    update.caughtAt = caughtAt.date;
  }
  if (hasField(body, "latitude") || hasField(body, "longitude")) {
    update.latitude = latitude;
    update.longitude = longitude;
  }
  if (hasField(body, "savedLocationId") && body.savedLocationId !== undefined) {
    update.savedLocationId = body.savedLocationId;
  } else if (hasField(body, "latitude") || hasField(body, "longitude")) {
    update.savedLocationId = null;
  }
  if (hasField(body, "weightLb") && body.weightLb !== undefined) update.weightGrams = poundsToGrams(body.weightLb);
  if (hasField(body, "lengthIn") && body.lengthIn !== undefined) update.lengthMm = inchesToMillimeters(body.lengthIn);
  if (hasField(body, "girthIn") && body.girthIn !== undefined) update.girthMm = inchesToMillimeters(body.girthIn);
  if (hasField(body, "baitOrLure") && body.baitOrLure !== undefined) update.baitOrLure = body.baitOrLure;
  if (hasField(body, "technique") && body.technique !== undefined) update.technique = body.technique;
  if (hasField(body, "notes") && body.notes !== undefined) update.notes = body.notes;
  if (hasField(body, "catchAndRelease") && body.catchAndRelease !== undefined) update.catchAndRelease = body.catchAndRelease;
  if (hasField(body, "photoPath") && body.photoPath !== undefined) update.photoPath = body.photoPath;
  try {
    await db.transaction(async tx => {
      if (update.photoPath !== undefined) await preparePhotoAttachment(tx, update.photoPath, context.group.id);
      const [current] = await tx.select({ photoPath: fishingCatchesTable.photoPath }).from(fishingCatchesTable)
        .where(eq(fishingCatchesTable.id, existing.id)).for("update");
      if (!current) return;
      await tx.update(fishingCatchesTable).set(update).where(eq(fishingCatchesTable.id, existing.id));
      if (update.photoPath !== undefined && current.photoPath !== update.photoPath) {
        await queuePhotoCleanup(tx, context.group.id, [current.photoPath]);
      }
    });
  } catch (error) {
    if (!(error instanceof PhotoUnavailableError)) throw error;
    res.status(400).json({ error: error.message });
    return;
  }

  const record = await getCatchForGroup(context.group.id, existing.id);
  if (!record) {
    res.status(404).json({ error: "Catch not found" });
    return;
  }
  res.json(UpdateCatchResponse.parse(record));
});

router.delete("/catches/:catchId", async (req, res): Promise<void> => {
  const params = DeleteCatchParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const userId = getSignedInUserId(req);
  const context = userId ? await findUserGroup(userId, req.get("x-fishing-group-id")) : null;
  if (!context || !userId) {
    res.status(404).json({ error: "Catch not found" });
    return;
  }
  const [existing] = await db
    .select({ id: fishingCatchesTable.id })
    .from(fishingCatchesTable)
    .where(and(eq(fishingCatchesTable.id, params.data.catchId), eq(fishingCatchesTable.groupId, context.group.id)))
    .limit(1);
  if (!existing) {
    res.status(404).json({ error: "Catch not found" });
    return;
  }
  if (!["owner", "admin"].includes(context.membership.role)) {
    res.status(403).json({ error: "Only group admins and owners can delete catches" });
    return;
  }
  await db.transaction(async tx => {
    const removed = await tx.delete(fishingCatchesTable).where(and(
      eq(fishingCatchesTable.id, existing.id), eq(fishingCatchesTable.groupId, context.group.id),
    )).returning({ photoPath: fishingCatchesTable.photoPath });
    await queuePhotoCleanup(tx, context.group.id, removed.map(row => row.photoPath));
  });
  res.status(204).end();
});

async function isActiveSpecies(speciesId: string): Promise<boolean> {
  const [species] = await db
    .select({ id: fishSpeciesTable.id })
    .from(fishSpeciesTable)
    .where(and(eq(fishSpeciesTable.id, speciesId), eq(fishSpeciesTable.active, true)))
    .limit(1);
  return Boolean(species);
}

async function isGroupAngler(groupId: string, userId: string): Promise<boolean> {
  const [member] = await db
    .select({ id: fishingGroupMembersTable.id })
    .from(fishingGroupMembersTable)
    .where(and(eq(fishingGroupMembersTable.groupId, groupId), eq(fishingGroupMembersTable.userId, userId)))
    .limit(1);
  return Boolean(member);
}

function validPhotoPath(path: string | null | undefined): boolean {
  return path == null || (path.startsWith("/objects/uploads/") && !path.includes(".."));
}

function toDate(value: string | Date): Date {
  return value instanceof Date ? value : new Date(value);
}

function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function parseCatchTimestamp(
  value: unknown,
  field: "from" | "to" | "caughtAt",
): { date?: Date; error?: string } {
  if (value === undefined) return {};
  if (typeof value !== "string") {
    return { error: `Invalid '${field}' timestamp. Use an RFC 3339 date-time with an explicit timezone.` };
  }

  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(Z|([+-])(\d{2}):(\d{2}))$/.exec(value);
  if (!match) {
    return { error: `Invalid '${field}' timestamp. Use an RFC 3339 date-time with an explicit timezone.` };
  }

  const [, yearText, monthText, dayText, hourText, minuteText, secondText, , , , offsetHourText, offsetMinuteText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = Number(secondText);
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leapYear ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  const offsetHour = offsetHourText === undefined ? 0 : Number(offsetHourText);
  const offsetMinute = offsetMinuteText === undefined ? 0 : Number(offsetMinuteText);

  if (
    month < 1 || month > 12 ||
    day < 1 || day > daysInMonth[month - 1] ||
    hour > 23 || minute > 59 || second > 59 ||
    offsetHour > 23 || offsetMinute > 59
  ) {
    return { error: `Invalid '${field}' timestamp. Use an RFC 3339 date-time with a valid date and time.` };
  }

  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) {
    return { error: `Invalid '${field}' timestamp. Use an RFC 3339 date-time with a valid date and time.` };
  }
  return { date };
}

function hasField<K extends string>(value: object, key: K): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

async function isSavedLocationInGroup(groupId: string, locationId: string): Promise<boolean> {
  const [location] = await db
    .select({ id: fishingSavedLocationsTable.id })
    .from(fishingSavedLocationsTable)
    .where(and(
      eq(fishingSavedLocationsTable.id, locationId),
      eq(fishingSavedLocationsTable.groupId, groupId),
    ))
    .limit(1);
  return !!location;
}

export default router;
