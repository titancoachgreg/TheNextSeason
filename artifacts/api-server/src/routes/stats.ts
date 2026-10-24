import { and, asc, desc, eq, isNotNull, sql } from "drizzle-orm";
import { Router, type IRouter } from "express";
import { GetSummaryQueryParams, GetSummaryResponse, GetCatchTimelineQueryParams, GetCatchTimelineResponse } from "@workspace/api-zod";
import { db, fishSpeciesTable, fishingCatchesTable, fishingGroupMembersTable, fishingUsersTable } from "@workspace/db";
import { canonicalTimeZone } from "../lib/timeZone";
import { getCatchForGroup } from "../lib/catchData";
import { findUserGroup, getSignedInUserId } from "../lib/fishingContext";
import { requireAuth } from "../middlewares/requireAuth";

const router: IRouter = Router();
router.use(requireAuth);

router.get("/stats/timeline", async (req, res): Promise<void> => {
  const parsed = GetCatchTimelineQueryParams.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: "Choose a valid timeline period and time zone." });
    return;
  }
  const userId = getSignedInUserId(req)!;
  const context = await findUserGroup(userId, req.get("x-fishing-group-id"));
  if (!context) {
    res.status(404).json({ error: "Select a group you belong to." });
    return;
  }
  const { anglerUserId, savedLocationId, speciesId, period = "all" } = parsed.data;
  if (anglerUserId) {
    const [member] = await db.select({ id: fishingGroupMembersTable.id }).from(fishingGroupMembersTable)
      .where(and(eq(fishingGroupMembersTable.groupId, context.group.id), eq(fishingGroupMembersTable.userId, anglerUserId))).limit(1);
    if (!member) {
      res.status(400).json({ error: "Choose an angler from this group." });
      return;
    }
  }
  const [profile] = await db.select({ timeZone: fishingUsersTable.timeZone }).from(fishingUsersTable)
    .where(eq(fishingUsersTable.id, userId)).limit(1);
  const timeZone = canonicalTimeZone(parsed.data.timeZone ?? profile?.timeZone ?? "UTC");
  if (!timeZone) {
    res.status(400).json({ error: "Choose a valid IANA time zone." });
    return;
  }
  const supported = await db.execute(sql`select 1 from pg_timezone_names where name = ${timeZone} limit 1`);
  if (!supported.rows.length) {
    res.status(400).json({ error: "This time zone is not supported." });
    return;
  }
  const filters = and(eq(fishingCatchesTable.groupId, context.group.id),
    anglerUserId ? eq(fishingCatchesTable.anglerUserId, anglerUserId) : undefined,
    savedLocationId ? eq(fishingCatchesTable.savedLocationId, savedLocationId) : undefined,
    speciesId ? eq(fishingCatchesTable.speciesId, speciesId) : undefined)!;
  const bounds = await db.execute<{ today: string; earliest: string | null; latest: string | null }>(sql`
    select to_char(current_timestamp at time zone ${timeZone}, 'YYYY-MM-DD') as today,
      to_char(min(${fishingCatchesTable.caughtAt}) at time zone ${timeZone}, 'YYYY-MM-DD') as earliest,
      to_char(max(${fishingCatchesTable.caughtAt}) at time zone ${timeZone}, 'YYYY-MM-DD') as latest
    from ${fishingCatchesTable} where ${filters}`);
  const { today, earliest, latest } = bounds.rows[0];
  const days = period === "30d" ? 30 : period === "90d" ? 90 : period === "365d" ? 365 : null;
  const startDate = days
    ? new Date(new Date(`${today}T00:00:00Z`).getTime() - (days - 1) * 86_400_000).toISOString().slice(0, 10)
    : earliest && earliest < today ? earliest : today;
  const endDate = days ? today : latest && latest > today ? latest : today;
  const span = (new Date(`${endDate}T00:00:00Z`).getTime() - new Date(`${startDate}T00:00:00Z`).getTime()) / 86_400_000;
  const interval = period === "30d" || (period === "all" && span <= 45) ? "day"
    : period === "90d" || (period === "all" && span <= 180) ? "week"
    : period === "365d" || span <= 1460 ? "month" : "year";
  // Bucket local calendar timestamps, not UTC dates or fixed 24-hour windows.
  // This handles both DST changes and dates that differ from UTC around midnight.
  const counts = await db.execute<{ date: string; count: number }>(sql`
    with totals as (
      select date_trunc(${interval}, ${fishingCatchesTable.caughtAt} at time zone ${timeZone}) as bucket,
        sum(${fishingCatchesTable.quantity})::integer as count
      from ${fishingCatchesTable}
      where ${filters}
        and ${fishingCatchesTable.caughtAt} >= (${startDate}::date::timestamp at time zone ${timeZone})
        and ${fishingCatchesTable.caughtAt} < ((${endDate}::date + 1)::timestamp at time zone ${timeZone})
      group by 1
    )
    select to_char(series.bucket, 'YYYY-MM-DD') as date, coalesce(totals.count, 0)::integer as count
    from generate_series(date_trunc(${interval}, ${startDate}::date::timestamp),
      date_trunc(${interval}, ${endDate}::date::timestamp), ('1 ' || ${interval})::interval) as series(bucket)
    left join totals on totals.bucket = series.bucket order by series.bucket`);
  res.json(GetCatchTimelineResponse.parse({ timeZone, period, interval, startDate, endDate, points: counts.rows }));
});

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
  const savedLocationId = params.data.savedLocationId;
  const speciesId = params.data.speciesId;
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
  if (savedLocationId) filters.push(eq(fishingCatchesTable.savedLocationId, savedLocationId));
  if (speciesId) filters.push(eq(fishingCatchesTable.speciesId, speciesId));

  const [aggregate] = await db
    .select({
      totalCatches: sql<number>`coalesce(sum(${fishingCatchesTable.quantity}), 0)::integer`,
      speciesCount: sql<number>`count(distinct ${fishingCatchesTable.speciesId})`,
      anglerCount: sql<number>`count(distinct ${fishingCatchesTable.anglerUserId})`,
      averageWeightGrams: sql<number | null>`avg(${fishingCatchesTable.weightGrams})`,
      averageLengthMm: sql<number | null>`avg(${fishingCatchesTable.lengthMm})`,
    })
    .from(fishingCatchesTable)
    .where(and(...filters));

  const speciesTotals = await db
    .select({
      speciesId: fishingCatchesTable.speciesId,
      speciesName: fishSpeciesTable.name,
      count: sql<number>`sum(${fishingCatchesTable.quantity})::integer`,
    })
    .from(fishingCatchesTable)
    .innerJoin(fishSpeciesTable, eq(fishSpeciesTable.id, fishingCatchesTable.speciesId))
    .where(and(...filters))
    .groupBy(fishingCatchesTable.speciesId, fishSpeciesTable.name)
    .orderBy(desc(sql`sum(${fishingCatchesTable.quantity})`), asc(fishSpeciesTable.name));

  const [personal] = await db
    .select({ total: sql<number>`coalesce(sum(${fishingCatchesTable.quantity}), 0)::integer` })
    .from(fishingCatchesTable)
    .where(
      and(
        ...filters,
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
      speciesTotals: speciesTotals.map((row) => ({
        speciesId: row.speciesId,
        speciesName: row.speciesName,
        count: Number(row.count),
      })),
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
