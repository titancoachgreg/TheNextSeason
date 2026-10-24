import { randomBytes } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { Router, type IRouter } from "express";
import {
  CreateGroupBody,
  CreateGroupResponse,
  GetCurrentGroupResponse,
  GetMeResponse,
  JoinGroupBody,
  JoinGroupResponse,
  ListSpeciesResponse,
  RemoveGroupMemberParams,
  RotateGroupInviteResponse,
} from "@workspace/api-zod";
import {
  db,
  fishSpeciesTable,
  fishingGroupMembersTable,
  fishingGroupsTable,
  fishingUsersTable,
} from "@workspace/db";
import { ensureFishingUser, findUserGroup, getSignedInUserId } from "../lib/fishingContext";
import { canRemoveGroupMember } from "../lib/memberPermissions";
import { requireAuth } from "../middlewares/requireAuth";

const router: IRouter = Router();
router.use(requireAuth);

const defaultSpecies = [
  ["Largemouth bass", "largemouth-bass"],
  ["Smallmouth bass", "smallmouth-bass"],
  ["Spotted bass", "spotted-bass"],
  ["Striped bass", "striped-bass"],
  ["White bass", "white-bass"],
  ["Crappie", "crappie"],
  ["Bluegill", "bluegill"],
  ["Other sunfish", "other-sunfish"],
  ["Channel catfish", "channel-catfish"],
  ["Flathead catfish", "flathead-catfish"],
  ["Walleye", "walleye"],
  ["Yellow perch", "yellow-perch"],
  ["Other", "other"],
] as const;

function newInviteCode(): string {
  return randomBytes(5).toString("hex").toUpperCase();
}

router.get("/me", async (req, res): Promise<void> => {
  const user = await ensureFishingUser(req);
  if (!user) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }
  const memberships = await db
    .select({
      groupId: fishingGroupsTable.id,
      name: fishingGroupsTable.name,
      role: fishingGroupMembersTable.role,
    })
    .from(fishingGroupMembersTable)
    .innerJoin(fishingGroupsTable, eq(fishingGroupsTable.id, fishingGroupMembersTable.groupId))
    .where(eq(fishingGroupMembersTable.userId, user.id))
    .orderBy(asc(fishingGroupMembersTable.joinedAt));

  res.json(
    GetMeResponse.parse({
      user: {
        id: user.id,
        displayName: user.displayName,
        email: user.email,
        imageUrl: user.imageUrl,
      },
      groups: memberships,
    }),
  );
});

router.post("/groups", async (req, res): Promise<void> => {
  const parsed = CreateGroupBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const user = await ensureFishingUser(req);
  const userId = getSignedInUserId(req);
  if (!user || !userId) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }
  const existing = await findUserGroup(userId);
  if (existing) {
    res.status(400).json({ error: "Your account is already in a fishing group" });
    return;
  }

  const group = await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(fishingGroupsTable)
      .values({
        name: parsed.data.name.trim(),
        inviteCode: newInviteCode(),
        ownerUserId: userId,
      })
      .returning();
    await tx.insert(fishingGroupMembersTable).values({
      groupId: created.id,
      userId,
      role: "owner",
    });
    return created;
  });

  res.status(201).json(
    CreateGroupResponse.parse({
      id: group.id,
      name: group.name,
      inviteCode: group.inviteCode,
      role: "owner",
      createdAt: group.createdAt,
    }),
  );
});

router.post("/groups/join", async (req, res): Promise<void> => {
  const parsed = JoinGroupBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.message });
    return;
  }
  const user = await ensureFishingUser(req);
  const userId = getSignedInUserId(req);
  if (!user || !userId) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }
  const current = await findUserGroup(userId);
  if (current) {
    res.status(400).json({ error: "Your account is already in a fishing group" });
    return;
  }
  const [group] = await db
    .select()
    .from(fishingGroupsTable)
    .where(eq(fishingGroupsTable.inviteCode, parsed.data.inviteCode.trim().toUpperCase()))
    .limit(1);
  if (!group) {
    res.status(404).json({ error: "Invite code not found" });
    return;
  }
  await db.insert(fishingGroupMembersTable).values({
    groupId: group.id,
    userId,
    role: "member",
  });
  res.json(
    JoinGroupResponse.parse({
      id: group.id,
      name: group.name,
      inviteCode: group.inviteCode,
      role: "member",
      createdAt: group.createdAt,
    }),
  );
});

router.get("/groups/current", async (req, res): Promise<void> => {
  const userId = getSignedInUserId(req);
  if (!userId) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }
  const context = await findUserGroup(userId);
  if (!context) {
    res.status(404).json({ error: "Create or join a fishing group first" });
    return;
  }
  const members = await db
    .select({
      userId: fishingUsersTable.id,
      displayName: fishingUsersTable.displayName,
      role: fishingGroupMembersTable.role,
      joinedAt: fishingGroupMembersTable.joinedAt,
    })
    .from(fishingGroupMembersTable)
    .innerJoin(fishingUsersTable, eq(fishingUsersTable.id, fishingGroupMembersTable.userId))
    .where(eq(fishingGroupMembersTable.groupId, context.group.id))
    .orderBy(asc(fishingGroupMembersTable.joinedAt));
  res.json(
    GetCurrentGroupResponse.parse({
      id: context.group.id,
      name: context.group.name,
      inviteCode: context.group.inviteCode,
      role: context.membership.role,
      createdAt: context.group.createdAt,
      members,
    }),
  );
});

router.post("/groups/current/invite", async (req, res): Promise<void> => {
  const userId = getSignedInUserId(req);
  if (!userId) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }
  const context = await findUserGroup(userId);
  if (!context) {
    res.status(404).json({ error: "Create or join a fishing group first" });
    return;
  }
  if (context.membership.role === "member") {
    res.status(403).json({ error: "Only group admins can rotate the invite code" });
    return;
  }
  const inviteCode = newInviteCode();
  await db
    .update(fishingGroupsTable)
    .set({ inviteCode })
    .where(eq(fishingGroupsTable.id, context.group.id));
  res.json(RotateGroupInviteResponse.parse({ inviteCode }));
});

router.delete("/groups/current/members/:memberId", async (req, res): Promise<void> => {
  const userId = getSignedInUserId(req);
  if (!userId) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }
  const params = RemoveGroupMemberParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const context = await findUserGroup(userId);
  if (!context) {
    res.status(404).json({ error: "Create or join a fishing group first" });
    return;
  }
  if (context.membership.role === "member") {
    res.status(403).json({ error: "Only group admins can remove members" });
    return;
  }
  const [target] = await db
    .select({
      userId: fishingGroupMembersTable.userId,
      role: fishingGroupMembersTable.role,
    })
    .from(fishingGroupMembersTable)
    .where(
      and(
        eq(fishingGroupMembersTable.groupId, context.group.id),
        eq(fishingGroupMembersTable.userId, params.data.memberId),
      ),
    )
    .limit(1);
  if (!target) {
    res.status(404).json({ error: "Group member not found" });
    return;
  }
  if (!canRemoveGroupMember(context.membership.role, target.role, target.userId === userId)) {
    res.status(403).json({ error: "You do not have permission to remove this group member" });
    return;
  }

  await db
    .delete(fishingGroupMembersTable)
    .where(
      and(
        eq(fishingGroupMembersTable.groupId, context.group.id),
        eq(fishingGroupMembersTable.userId, target.userId),
      ),
    );
  res.status(204).end();
});

router.get("/species", async (_req, res): Promise<void> => {
  await db
    .insert(fishSpeciesTable)
    .values(defaultSpecies.map(([name, slug]) => ({ name, slug })))
    .onConflictDoNothing({ target: fishSpeciesTable.slug });
  const species = await db
    .select({ id: fishSpeciesTable.id, slug: fishSpeciesTable.slug, name: fishSpeciesTable.name })
    .from(fishSpeciesTable)
    .where(eq(fishSpeciesTable.active, true))
    .orderBy(asc(fishSpeciesTable.name));
  res.json(ListSpeciesResponse.parse(species));
});

export default router;
