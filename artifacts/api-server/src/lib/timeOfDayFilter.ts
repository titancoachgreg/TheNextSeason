import { eq, sql, type SQL } from "drizzle-orm";
import { db, fishingCatchesTable, fishingUsersTable } from "@workspace/db";
import { canonicalTimeZone } from "./timeZone";

export type TimeOfDay = "dawn" | "morning" | "midday" | "afternoon" | "night";

const timeOfDayBounds: Record<TimeOfDay, { start: string; end: string }> = {
  dawn: { start: "04:00", end: "07:00" },
  morning: { start: "07:00", end: "11:00" },
  midday: { start: "11:00", end: "15:00" },
  afternoon: { start: "15:00", end: "19:00" },
  night: { start: "19:00", end: "04:00" },
};

export function timeFilterError(timeOfDay?: TimeOfDay, startTime?: string, endTime?: string): string | null {
  const hasStart = startTime !== undefined;
  const hasEnd = endTime !== undefined;
  if (hasStart !== hasEnd) return "Enter both a start and end time.";
  if (timeOfDay && (hasStart || hasEnd)) return "Choose a preset or a custom time range, not both.";
  if (hasStart && startTime === endTime) return "Start and end time must be different.";
  return null;
}

export function makeTimeFilter(timeZone: string, timeOfDay?: TimeOfDay, startTime?: string, endTime?: string): SQL | undefined {
  const bounds = timeOfDay ? timeOfDayBounds[timeOfDay] : startTime && endTime ? { start: startTime, end: endTime } : undefined;
  if (!bounds) return undefined;
  const localTime = sql`(${fishingCatchesTable.caughtAt} at time zone ${timeZone})::time`;
  return bounds.start < bounds.end
    ? sql`${localTime} >= ${bounds.start}::time and ${localTime} < ${bounds.end}::time`
    : sql`(${localTime} >= ${bounds.start}::time or ${localTime} < ${bounds.end}::time)`;
}

export async function resolveTimeZone(userId: string, requested?: string): Promise<string | null> {
  const [profile] = await db.select({ timeZone: fishingUsersTable.timeZone })
    .from(fishingUsersTable).where(eq(fishingUsersTable.id, userId)).limit(1);
  const timeZone = canonicalTimeZone(requested ?? profile?.timeZone ?? "UTC");
  if (!timeZone) return null;
  const supported = await db.execute(sql`select 1 from pg_timezone_names where name = ${timeZone} limit 1`);
  return supported.rows.length ? timeZone : null;
}
