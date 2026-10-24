import { and, asc, count, desc, eq, isNotNull, sql } from "drizzle-orm";
import { Router, type IRouter } from "express";
import { GetSummaryQueryParams, GetSummaryResponse } from "@workspace/api-zod";
import { db, fishingCatchesTable, fishingGroupMembersTable } from "@workspace/db";
import { getCatchForGroup } from "../lib/catchData";
import { findUserGroup, getSignedInUserId } from "../lib/fishingContext";
import { requireAuth } from "../middlewares/requireAuth";

const router: IRouter = Router();
router.use(requireAuth);

router.get("/stats/summary", async (req, res): Promise<void> => {
  const params = GetSummaryQueryParams.safeParse(req.query);
  if (!params.success) {
    res.status(400).json({ error: "Invalid stats filters" });
    return;
  }
  const userId = getSignedInUserId(req);
  const context = userId ? await findUserGroup(userId, req.get("x-fishing-group-id")) : null;
  if (!context || !userId) {
    res.status(404).json({ error: "Create or join a fishing group first" });
    return;
  }
  const anglerUserId = params.data.anglerUserId;
  if (anglerUserId) {
    const [member] = await db.select({ id: fishingGroupMembersTable.id }).from(fishingGroupMembersTable)
      .where(and(eq(fishingGroupMembersTable.groupId, context.group.id), eq(fishingGroupMembersTable.userId, anglerUserId))).limit(1);
    if (!member) {
      res.status(400).json({ error: "Choose an angler from this group" });
      return;
    }
  }
  const filters = [eq(fishingCatchesTable.groupId, context.group.id)];
  if (anglerUserId) filters.push(eq(fishingCatchesTable.anglerUserId, anglerUserId));

  const [aggregate] = await db
    .select({
      totalCatches: count(),
      speciesCount: sql<number>`count(distinct ${fishingCatchesTable.speciesId})`,
      anglerCount: sql<number>`count(distinct ${fishingCatchesTable.anglerUserId})`,
      averageWeightGrams: sql<number | null>`avg(${fishingCatchesTable.weightGrams})`,
      averageLengthMm: sql<number | null>`avg(${fishingCatchesTable.lengthMm})`,
    })
    .from(fishingCatchesTable)
    .where(and(...filters));

  const [personal] = await db
    .select({ total: count() })
    .from(fishingCatchesTable)
    .where(
      and(
        eq(fishingCatchesTable.groupId, context.group.id),
        eq(fishingCatchesTable.anglerUserId, anglerUserId || userId),
      ),
    );

  const [heaviestRow] = await db
    .select({ id: fishingCatchesTable.id })
    .from(fishingCatchesTable)
    .where(
      and(
        ...filters,
        isNotNull(fishingCatchesTable.weightGrams),
      ),
    )
    .orderBy(desc(fishingCatchesTable.weightGrams), asc(fishingCatchesTable.caughtAt), asc(fishingCatchesTable.id))
    .limit(1);
  const [longestRow] = await db
    .select({ id: fishingCatchesTable.id })
    .from(fishingCatchesTable)
    .where(
      and(
        ...filters,
        isNotNull(fishingCatchesTable.lengthMm),
      ),
    )
    .orderBy(desc(fishingCatchesTable.lengthMm), asc(fishingCatchesTable.caughtAt), asc(fishingCatchesTable.id))
    .limit(1);

  const heaviestCatch = heaviestRow
    ? await getCatchForGroup(context.group.id, heaviestRow.id)
    : null;
  const longestCatch = longestRow
    ? await getCatchForGroup(context.group.id, longestRow.id)
    : null;

  res.json(
    GetSummaryResponse.parse({
      totalCatches: aggregate?.totalCatches ?? 0,
      speciesCount: Number(aggregate?.speciesCount ?? 0),
      anglerCount: Number(aggregate?.anglerCount ?? 0),
      measuredWeightAverageLb:
        aggregate?.averageWeightGrams == null
          ? null
          : Number(aggregate.averageWeightGrams) / 453.59237,
      measuredLengthAverageIn:
        aggregate?.averageLengthMm == null
          ? null
          : Number(aggregate.averageLengthMm) / 25.4,
      heaviestCatch,
      longestCatch,
      personalCatchCount: personal?.total ?? 0,
    }),
  );
});

export default router;
