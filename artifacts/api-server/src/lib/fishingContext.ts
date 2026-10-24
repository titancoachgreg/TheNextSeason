import { clerkClient, getAuth } from "@clerk/express";
import type { Request, Response } from "express";
import { and, eq, sql } from "drizzle-orm";
import { db, fishingAccountDeletionsTable, fishingGroupMembersTable, fishingGroupsTable, fishingUsersTable } from "@workspace/db";
import type { FishingGroupMember, FishingUser } from "@workspace/db";

export function getSignedInUserId(req: Request): string | undefined {
  return getAuth(req).userId ?? undefined;
}

export async function ensureFishingUser(req: Request): Promise<FishingUser | null> {
  const userId = getSignedInUserId(req);
  if (!userId) return null;

  const claims = (getAuth(req).sessionClaims ?? {}) as Record<string, unknown>;
  const identity = await clerkClient.users.getUser(userId);
  const primaryEmail = identity.emailAddresses.find(address => address.id === identity.primaryEmailAddressId);
  const email =
    (primaryEmail?.verification?.status === "verified" ? primaryEmail.emailAddress.toLowerCase() : undefined) ??
    readString(claims.email) ??
    readString(claims.email_address) ??
    `${userId}@users.invalid`;
  const claimDisplayName =
    [identity.firstName, identity.lastName].filter(Boolean).join(" ").trim() ||
    readString(claims.name) ||
    [readString(claims.given_name), readString(claims.family_name)]
      .filter(Boolean)
      .join(" ");
  const imageUrl = identity.imageUrl ?? readString(claims.image_url) ?? readString(claims.picture) ?? null;
  return db.transaction(async tx => {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${userId}, 0))`);
  const [deletion] = await tx.select({ id: fishingAccountDeletionsTable.userId }).from(fishingAccountDeletionsTable)
    .where(eq(fishingAccountDeletionsTable.userId, userId)).limit(1);
  if (deletion) return null;
  const [existingUser] = await tx
    .select({ displayName: fishingUsersTable.displayName })
    .from(fishingUsersTable)
    .where(eq(fishingUsersTable.id, userId))
    .limit(1);
  const displayName =
    claimDisplayName && claimDisplayName.toLowerCase() !== "angler"
      ? claimDisplayName
      : existingUser?.displayName ?? "Angler";

  const [user] = await tx
    .insert(fishingUsersTable)
    .values({ id: userId, displayName: displayName || "Angler", email, imageUrl })
    .onConflictDoUpdate({
      target: fishingUsersTable.id,
      set: {
        email,
        imageUrl,
        updatedAt: new Date(),
      },
    })
    .returning();
  return user ?? null;
  });
}

export async function findUserGroup(
  userId: string,
  requestedGroupId?: string,
): Promise<{ group: typeof fishingGroupsTable.$inferSelect; membership: FishingGroupMember } | null> {
  if (requestedGroupId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestedGroupId)) return null;
  const filters = [eq(fishingGroupMembersTable.userId, userId)];
  if (requestedGroupId) filters.push(eq(fishingGroupMembersTable.groupId, requestedGroupId));
  const [result] = await db
    .select({ group: fishingGroupsTable, membership: fishingGroupMembersTable })
    .from(fishingGroupMembersTable)
    .innerJoin(fishingGroupsTable, eq(fishingGroupMembersTable.groupId, fishingGroupsTable.id))
    .where(and(...filters))
    .orderBy(fishingGroupMembersTable.joinedAt)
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
