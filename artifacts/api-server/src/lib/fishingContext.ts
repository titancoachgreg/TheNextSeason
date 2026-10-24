import { getAuth } from "@clerk/express";
import type { Request, Response } from "express";
import { and, eq } from "drizzle-orm";
import { db, fishingGroupMembersTable, fishingGroupsTable, fishingUsersTable } from "@workspace/db";
import type { FishingGroupMember, FishingUser } from "@workspace/db";

export function getSignedInUserId(req: Request): string | undefined {
  return getAuth(req).userId ?? undefined;
}

export async function ensureFishingUser(req: Request): Promise<FishingUser | null> {
  const userId = getSignedInUserId(req);
  if (!userId) return null;

  const claims = (getAuth(req).sessionClaims ?? {}) as Record<string, unknown>;
  const email =
    readString(claims.email) ??
    readString(claims.email_address) ??
    `${userId}@users.invalid`;
  const displayName =
    readString(claims.name) ??
    [readString(claims.given_name), readString(claims.family_name)]
      .filter(Boolean)
      .join(" ") ??
    "Angler";
  const imageUrl = readString(claims.image_url) ?? readString(claims.picture) ?? null;

  const [user] = await db
    .insert(fishingUsersTable)
    .values({ id: userId, displayName: displayName || "Angler", email, imageUrl })
    .onConflictDoUpdate({
      target: fishingUsersTable.id,
      set: {
        displayName: displayName || "Angler",
        email,
        imageUrl,
        updatedAt: new Date(),
      },
    })
    .returning();
  return user ?? null;
}

export async function findUserGroup(
  userId: string,
): Promise<{ group: typeof fishingGroupsTable.$inferSelect; membership: FishingGroupMember } | null> {
  const [result] = await db
    .select({ group: fishingGroupsTable, membership: fishingGroupMembersTable })
    .from(fishingGroupMembersTable)
    .innerJoin(fishingGroupsTable, eq(fishingGroupMembersTable.groupId, fishingGroupsTable.id))
    .where(eq(fishingGroupMembersTable.userId, userId))
    .limit(1);

  return result ?? null;
}

export async function userIsGroupMember(userId: string, groupId: string): Promise<boolean> {
  const [membership] = await db
    .select({ id: fishingGroupMembersTable.id })
    .from(fishingGroupMembersTable)
    .where(
      and(
        eq(fishingGroupMembersTable.userId, userId),
        eq(fishingGroupMembersTable.groupId, groupId),
      ),
    )
    .limit(1);
  return Boolean(membership);
}

export function sendGroupRequired(res: Response): void {
  res.status(404).json({ error: "Create or join a fishing group first" });
}

function readString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}
