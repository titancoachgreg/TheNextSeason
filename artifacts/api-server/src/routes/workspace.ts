import { randomBytes } from "node:crypto";
import { and, asc, eq, isNotNull } from "drizzle-orm";
import { Router, type IRouter } from "express";
import { queueGroupPhotoCleanup, queuePhotoCleanup } from "../lib/photoCleanup";
import groupInvitationsRouter from "./groupInvitations";
import groupBackupRouter from "./groupBackup";
import {
  CreateGroupBody,
  CreateGroupResponse,
  DeleteCurrentGroupBody,
  GetCurrentGroupResponse,
  GetMeResponse,
  JoinGroupBody,
  JoinGroupResponse,
  LeaveCurrentGroupBody,
  LeaveCurrentGroupResponse,
  ListSpeciesResponse,
  RemoveGroupMemberParams,
  RotateGroupInviteResponse,
  RenameCurrentGroupBody,
  TransferGroupOwnershipBody,
} from "@workspace/api-zod";
import {
  db,
  fishSpeciesTable,
  fishingGroupMembersTable,
  fishingGroupsTable,
  fishingGroupInvitationsTable,
  fishingUsersTable,
  fishingCatchesTable,
  fishingTripsTable,
  fishingSavedLocationsTable,
} from "@workspace/db";
import { ensureFishingUser, findUserGroup, getSignedInUserId } from "../lib/fishingContext";
import { canRemoveGroupMember } from "../lib/memberPermissions";
import { requireAuth } from "../middlewares/requireAuth";

const router: IRouter = Router();
router.use(requireAuth);
router.use(groupInvitationsRouter);
router.use(groupBackupRouter);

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
        timeZone: user.timeZone,
      },
      groups: memberships,
    }),
  );
});

router.patch("/me/profile", async (req, res): Promise<void> => {
  const userId = getSignedInUserId(req);
  const displayName = typeof req.body?.displayName === "string" ? req.body.displayName.trim() : "";
  if (!userId) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }
  if (displayName.length < 2 || displayName.length > 80) {
    res.status(400).json({ error: "Name must be between 2 and 80 characters" });
    return;
  }
  const user = await ensureFishingUser(req);
  if (!user) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }
  const [updated] = await db.update(fishingUsersTable)
    .set({ displayName, updatedAt: new Date() })
    .where(eq(fishingUsersTable.id, userId))
    .returning();
  res.json({ displayName: updated.displayName });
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
  const group = await db.transaction(async tx => {
    const [found] = await tx.select().from(fishingGroupsTable)
      .where(and(eq(fishingGroupsTable.inviteCode, parsed.data.inviteCode.trim().toUpperCase()), isNotNull(fishingGroupsTable.ownerUserId)))
      .limit(1).for("update");
    if (!found) return null;
    await tx.insert(fishingGroupMembersTable).values({ groupId: found.id, userId, role: "member" }).onConflictDoNothing();
    return found;
  });
  if (!group) {
    res.status(404).json({ error: "Invite code not found" });
    return;
  }
  const membership = await findUserGroup(userId, group.id);
  res.json(
    JoinGroupResponse.parse({
      id: group.id,
      name: group.name,
      inviteCode: membership?.membership.role === "member" ? "" : group.inviteCode,
      role: membership?.membership.role ?? "member",
      createdAt: group.createdAt,
    }),
  );
});

router.patch("/groups/current", async (req, res): Promise<void> => {
  const parsed = RenameCurrentGroupBody.safeParse(req.body);
  const name = parsed.success ? parsed.data.name.trim() : "";
  if (!parsed.success || name.length < 2 || name.length > 80) {
    res.status(400).json({ error: "Group names must be between 2 and 80 characters" });
    return;
  }
  const userId = getSignedInUserId(req);
  const context = userId ? await findUserGroup(userId, req.get("x-fishing-group-id")) : null;
  if (!context || !userId) {
    res.status(404).json({ error: "Group not found" });
    return;
  }
  if (parsed.data.groupId !== context.group.id) {
    res.status(400).json({ error: "The selected group changed. Reload settings before renaming it." });
    return;
  }
  const result = await db.transaction(async tx => {
    const [group] = await tx.select({ id: fishingGroupsTable.id }).from(fishingGroupsTable)
      .where(eq(fishingGroupsTable.id, context.group.id)).for("update");
    if (!group) return 404;
    const [membership] = await tx.select({ role: fishingGroupMembersTable.role }).from(fishingGroupMembersTable)
      .where(and(eq(fishingGroupMembersTable.groupId, group.id), eq(fishingGroupMembersTable.userId, userId))).for("update");
    if (!membership || !["owner", "admin"].includes(membership.role)) return 403;
    await tx.update(fishingGroupsTable).set({ name }).where(eq(fishingGroupsTable.id, group.id));
    return 204;
  });
  if (result !== 204) {
    res.status(result).json({ error: result === 403 ? "Only group owners and admins can rename a group" : "Group not found" });
    return;
  }
  res.status(204).end();
});

router.delete("/groups/current", async (req, res): Promise<void> => {
  const parsed = DeleteCurrentGroupBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Confirm the group ID and type its name to delete it" });
    return;
  }
  const userId = getSignedInUserId(req);
  const context = userId ? await findUserGroup(userId, req.get("x-fishing-group-id")) : null;
  if (!context || !userId) {
    res.status(404).json({ error: "Group not found" });
    return;
  }
  if (context.membership.role !== "owner" || context.group.ownerUserId !== userId) {
    res.status(403).json({ error: "Only the group owner can delete this group" });
    return;
  }
  if (parsed.data.groupId !== context.group.id) {
    res.status(400).json({ error: "The selected group changed. Reload settings before deleting." });
    return;
  }
  const result = await db.transaction(async tx => {
    // Serialize deletion against changes to group ownership and dependent inserts.
    const [group] = await tx.select().from(fishingGroupsTable)
      .where(eq(fishingGroupsTable.id, parsed.data.groupId)).for("update");
    if (!group) return 404;
    const [membership] = await tx.select().from(fishingGroupMembersTable)
      .where(and(eq(fishingGroupMembersTable.groupId, group.id), eq(fishingGroupMembersTable.userId, userId))).for("update");
    if (group.ownerUserId !== userId || membership?.role !== "owner") return 403;
    if (parsed.data.confirmationName !== group.name) return 400;
    // Catches reference trips, so remove them before trips. No user accounts are deleted.
    const removed = await tx.delete(fishingCatchesTable).where(eq(fishingCatchesTable.groupId, group.id))
      .returning({ photoPath: fishingCatchesTable.photoPath });
    await queuePhotoCleanup(tx, group.id, removed.map(row => row.photoPath));
    await queueGroupPhotoCleanup(tx, group.id);
    await tx.delete(fishingTripsTable).where(eq(fishingTripsTable.groupId, group.id));
    await tx.delete(fishingSavedLocationsTable).where(eq(fishingSavedLocationsTable.groupId, group.id));
    await tx.delete(fishingGroupInvitationsTable).where(eq(fishingGroupInvitationsTable.groupId, group.id));
    await tx.delete(fishingGroupMembersTable).where(eq(fishingGroupMembersTable.groupId, group.id));
    await tx.delete(fishingGroupsTable).where(eq(fishingGroupsTable.id, group.id));
    return 204;
  });
  if (result !== 204) {
    res.status(result).json({ error: result === 400 ? "The group name did not match. Nothing was deleted." : result === 403 ? "Only the group owner can delete this group" : "Group not found" });
    return;
  }
  res.status(204).end();
});

router.post("/groups/current/leave", async (req, res): Promise<void> => {
  const parsed = LeaveCurrentGroupBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Confirm the group ID before leaving" });
    return;
  }
  const userId = getSignedInUserId(req)!; // requireAuth applies to every workspace route.
  if (req.get("x-fishing-group-id") !== parsed.data.groupId) {
    res.status(400).json({ error: "The selected group changed. Reload settings before leaving." });
    return;
  }
  const result = await db.transaction(async tx => {
    const [group] = await tx.select().from(fishingGroupsTable)
      .where(eq(fishingGroupsTable.id, parsed.data.groupId)).for("update");
    if (!group) return { status: 404 as const };
    const [membership] = await tx.select().from(fishingGroupMembersTable)
      .where(and(eq(fishingGroupMembersTable.groupId, group.id), eq(fishingGroupMembersTable.userId, userId))).for("update");
    if (!membership) return { status: 404 as const };
    // Protect both ownership representations, even if legacy data is inconsistent.
    if (group.ownerUserId === userId || membership.role === "owner") return { status: 409 as const };
    await tx.delete(fishingGroupMembersTable).where(eq(fishingGroupMembersTable.id, membership.id));
    const [next] = await tx.select({ groupId: fishingGroupMembersTable.groupId }).from(fishingGroupMembersTable)
      .where(eq(fishingGroupMembersTable.userId, userId))
      .orderBy(asc(fishingGroupMembersTable.joinedAt), asc(fishingGroupMembersTable.groupId)).limit(1);
    return { status: 200 as const, nextGroupId: next?.groupId ?? null };
  });
  if (result.status !== 200) {
    res.status(result.status).json({ error: result.status === 409
      ? "Transfer ownership to an existing member before leaving this group"
      : "Group not found or you are no longer a member" });
    return;
  }
  res.json(LeaveCurrentGroupResponse.parse({ nextGroupId: result.nextGroupId }));
});

router.post("/groups/current/ownership", async (req, res): Promise<void> => {
  const parsed = TransferGroupOwnershipBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Choose an existing group member to become owner" });
    return;
  }
  const userId = getSignedInUserId(req)!;
  if (req.get("x-fishing-group-id") !== parsed.data.groupId || parsed.data.memberId === userId) {
    res.status(400).json({ error: "Select another member of the current group to become owner" });
    return;
  }
  const status = await db.transaction(async tx => {
    // All ownership, role, removal, leave and deletion operations lock the group first.
    const [group] = await tx.select().from(fishingGroupsTable)
      .where(eq(fishingGroupsTable.id, parsed.data.groupId)).for("update");
    if (!group) return 404;
    const memberships = await tx.select().from(fishingGroupMembersTable)
      .where(eq(fishingGroupMembersTable.groupId, group.id)).for("update");
    const actor = memberships.find(member => member.userId === userId);
    if (!actor) return 404;
    if (group.ownerUserId !== userId || actor.role !== "owner") return 403;
    if (!memberships.some(member => member.userId === parsed.data.memberId)) return 404;
    // Demote the previous owner to admin; ownership can only be granted by this route.
    await tx.update(fishingGroupMembersTable).set({ role: "admin" })
      .where(and(eq(fishingGroupMembersTable.groupId, group.id), eq(fishingGroupMembersTable.role, "owner")));
    await tx.update(fishingGroupMembersTable).set({ role: "owner" })
      .where(and(eq(fishingGroupMembersTable.groupId, group.id), eq(fishingGroupMembersTable.userId, parsed.data.memberId)));
    await tx.update(fishingGroupsTable).set({ ownerUserId: parsed.data.memberId })
      .where(eq(fishingGroupsTable.id, group.id));
    return 204;
  });
  if (status !== 204) {
    res.status(status).json({ error: status === 403 ? "Only the current owner can transfer ownership" : "Group or selected member not found" });
    return;
  }
  res.status(204).end();
});

router.get("/groups/current", async (req, res): Promise<void> => {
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
      inviteCode: context.membership.role === "member" ? "" : context.group.inviteCode,
      role: context.membership.role,
      createdAt: context.group.createdAt,
      members,
    }),
  );
});

router.patch("/groups/current/members/:memberId/role", async (req, res): Promise<void> => {
  const userId = getSignedInUserId(req);
  const context = userId ? await findUserGroup(userId, req.get("x-fishing-group-id")) : null;
  const memberId = req.params.memberId;
  const role = req.body?.role;
  if (!context || !userId) {
    res.status(404).json({ error: "Select a group you belong to" });
    return;
  }
  if (!["owner", "admin"].includes(context.membership.role) || !["admin", "member"].includes(role)) {
    res.status(403).json({ error: "Only group admins can change member roles" });
    return;
  }
  const status = await db.transaction(async tx => {
    const [group] = await tx.select().from(fishingGroupsTable)
      .where(eq(fishingGroupsTable.id, context.group.id)).for("update");
    if (!group) return 404;
    const memberships = await tx.select().from(fishingGroupMembersTable)
      .where(eq(fishingGroupMembersTable.groupId, group.id)).for("update");
    const actor = memberships.find(member => member.userId === userId);
    const target = memberships.find(member => member.userId === memberId);
    if (!actor || !["owner", "admin"].includes(actor.role)) return 403;
    if (!target) return 404;
    if (target.role === "owner" || memberId === group.ownerUserId || memberId === userId) return 403;
    await tx.update(fishingGroupMembersTable).set({ role }).where(eq(fishingGroupMembersTable.id, target.id));
    return 204;
  });
  if (status !== 204) {
    res.status(status).json({ error: status === 403 ? "Only group admins can change other non-owner roles" : "Group member not found" });
    return;
  }
  res.status(204).end();
});

router.post("/groups/current/invite", async (req, res): Promise<void> => {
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
  const context = await findUserGroup(userId, req.get("x-fishing-group-id"));
  if (!context) {
    res.status(404).json({ error: "Create or join a fishing group first" });
    return;
  }
  if (context.membership.role === "member") {
    res.status(403).json({ error: "Only group admins can remove members" });
    return;
  }
  const status = await db.transaction(async tx => {
    const [group] = await tx.select().from(fishingGroupsTable)
      .where(eq(fishingGroupsTable.id, context.group.id)).for("update");
    if (!group) return 404;
    const memberships = await tx.select().from(fishingGroupMembersTable)
      .where(eq(fishingGroupMembersTable.groupId, group.id)).for("update");
    const actor = memberships.find(member => member.userId === userId);
    const target = memberships.find(member => member.userId === params.data.memberId);
    if (!target) return 404;
    if (!actor || group.ownerUserId === target.userId || !canRemoveGroupMember(actor.role, target.role, target.userId === userId)) return 403;
    await tx.delete(fishingGroupMembersTable).where(eq(fishingGroupMembersTable.id, target.id));
    return 204;
  });
  if (status !== 204) {
    res.status(status).json({ error: status === 403 ? "You do not have permission to remove this group member" : "Group member not found" });
    return;
  }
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
