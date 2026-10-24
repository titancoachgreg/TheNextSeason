import { createHash, randomBytes } from "node:crypto";
import { and, asc, count, eq, gte } from "drizzle-orm";
import { Router, type IRouter } from "express";
import { ReplitConnectors } from "@replit/connectors-sdk";
import {
  CreateGroupBody,
  CreateGroupResponse,
  DeleteCurrentGroupBody,
  GetCurrentGroupResponse,
  GetMeResponse,
  JoinGroupBody,
  JoinGroupResponse,
  ListSpeciesResponse,
  RemoveGroupMemberParams,
  RotateGroupInviteResponse,
  RenameCurrentGroupBody,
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
import { createGroupInvitationMessage } from "../lib/groupInvitationEmail";
import { requireAuth } from "../middlewares/requireAuth";

const router: IRouter = Router();
router.use(requireAuth);
const connectors = new ReplitConnectors();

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
  const [group] = await db
    .select()
    .from(fishingGroupsTable)
    .where(eq(fishingGroupsTable.inviteCode, parsed.data.inviteCode.trim().toUpperCase()))
    .limit(1);
  if (!group) {
    res.status(404).json({ error: "Invite code not found" });
    return;
  }
  await db.insert(fishingGroupMembersTable).values({ groupId: group.id, userId, role: "member" }).onConflictDoNothing();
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
    await tx.delete(fishingCatchesTable).where(eq(fishingCatchesTable.groupId, group.id));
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

router.post("/groups/current/invitations", async (req, res): Promise<void> => {
  const userId = getSignedInUserId(req);
  const context = userId ? await findUserGroup(userId, req.get("x-fishing-group-id")) : null;
  const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
  const role = req.body?.role === "admin" ? "admin" : req.body?.role === "member" ? "member" : null;
  if (!userId || !context) {
    res.status(404).json({ error: "Select a group you belong to" });
    return;
  }
  if (!["owner", "admin"].includes(context.membership.role)) {
    res.status(403).json({ error: "Only group admins can invite people" });
    return;
  }
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !role) {
    res.status(400).json({ error: "Enter a valid email and choose a group role" });
    return;
  }
  const [recentInvites] = await db.select({ total: count() }).from(fishingGroupInvitationsTable)
    .where(and(eq(fishingGroupInvitationsTable.groupId, context.group.id), gte(fishingGroupInvitationsTable.createdAt, new Date(Date.now() - 60 * 60 * 1000))));
  if (recentInvites.total >= 30) {
    res.status(429).json({ error: "This group has sent 30 invitations in the last hour. Please try again later." });
    return;
  }
  const [alreadyMember] = await db.select({ id: fishingGroupMembersTable.id })
    .from(fishingGroupMembersTable)
    .innerJoin(fishingUsersTable, eq(fishingUsersTable.id, fishingGroupMembersTable.userId))
    .where(and(eq(fishingGroupMembersTable.groupId, context.group.id), eq(fishingUsersTable.email, email)))
    .limit(1);
  if (alreadyMember) {
    res.status(409).json({ error: "That person is already in this group" });
    return;
  }
  const token = randomBytes(32).toString("base64url");
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const [invitation] = await db.insert(fishingGroupInvitationsTable).values({
    groupId: context.group.id,
    email,
    role,
    invitedByUserId: userId,
    tokenHash,
    expiresAt,
  }).returning();
  const forwardedHost = req.get("x-forwarded-host")?.split(",")[0]?.trim();
  const host = forwardedHost || req.get("host");
  if (!host) {
    await db.delete(fishingGroupInvitationsTable).where(eq(fishingGroupInvitationsTable.id, invitation.id));
    res.status(500).json({ error: "Could not create an invitation link" });
    return;
  }
  const inviteUrl = `https://${host}/group/accept?token=${encodeURIComponent(token)}`;
  const raw = createGroupInvitationMessage({ to: email, groupName: context.group.name, role, inviteUrl, expiresAt });
  try {
    const response = await connectors.proxy("google-mail", "/gmail/v1/users/me/messages/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ raw }),
    });
    if (!response.ok) throw new Error(`Gmail send failed (${response.status})`);
  } catch (error) {
    await db.delete(fishingGroupInvitationsTable).where(eq(fishingGroupInvitationsTable.id, invitation.id));
    req.log?.error({ error }, "Could not send group invitation");
    res.status(502).json({ error: "The invitation email could not be sent. Check the connected Gmail account and permissions." });
    return;
  }
  res.status(201).json({ email, role, expiresAt });
});

router.post("/groups/invitations/accept", async (req, res): Promise<void> => {
  const user = await ensureFishingUser(req);
  const userId = getSignedInUserId(req);
  const token = typeof req.body?.token === "string" ? req.body.token : "";
  if (!user || !userId) {
    res.status(401).json({ error: "Sign in to accept this invitation" });
    return;
  }
  if (!token || token.length > 200) {
    res.status(400).json({ error: "Invitation link is invalid" });
    return;
  }
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const [invitation] = await db.select().from(fishingGroupInvitationsTable)
    .where(eq(fishingGroupInvitationsTable.tokenHash, tokenHash)).limit(1);
  if (!invitation || invitation.acceptedAt || invitation.expiresAt <= new Date()) {
    res.status(410).json({ error: "This invitation has expired or was already used" });
    return;
  }
  if (user.email.trim().toLowerCase() !== invitation.email) {
    res.status(403).json({ error: "Sign in with the email address that received the invitation" });
    return;
  }
  await db.transaction(async (tx) => {
    await tx.insert(fishingGroupMembersTable).values({
      groupId: invitation.groupId,
      userId,
      role: invitation.role,
    }).onConflictDoNothing();
    await tx.update(fishingGroupInvitationsTable).set({ acceptedAt: new Date() })
      .where(eq(fishingGroupInvitationsTable.id, invitation.id));
  });
  res.json({ groupId: invitation.groupId });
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
  const [target] = await db.select({ role: fishingGroupMembersTable.role }).from(fishingGroupMembersTable)
    .where(and(eq(fishingGroupMembersTable.groupId, context.group.id), eq(fishingGroupMembersTable.userId, memberId))).limit(1);
  if (!target || target.role === "owner" || memberId === userId) {
    res.status(403).json({ error: "The owner’s role and your own role cannot be changed here" });
    return;
  }
  const updated = await db.update(fishingGroupMembersTable).set({ role })
    .where(and(
      eq(fishingGroupMembersTable.groupId, context.group.id),
      eq(fishingGroupMembersTable.userId, memberId),
    )).returning({ userId: fishingGroupMembersTable.userId });
  if (!updated.length) {
    res.status(404).json({ error: "Group member not found" });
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
