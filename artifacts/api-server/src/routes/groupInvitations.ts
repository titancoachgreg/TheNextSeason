import { createHash, randomBytes } from "node:crypto";
import { and, count, desc, eq, gte, inArray, isNull } from "drizzle-orm";
import { Router, type IRouter } from "express";
import { ReplitConnectors } from "@replit/connectors-sdk";
import {
  db, fishingGroupInvitationsTable as invitations, fishingInvitationDeliveriesTable as deliveries,
  fishingGroupMembersTable as members, fishingGroupsTable as groups, fishingUsersTable as users,
} from "@workspace/db";
import {
  SendGroupInvitationBody, ResendGroupInvitationParams, RevokeGroupInvitationParams,
  AcceptGroupInvitationBody, ListGroupInvitationsResponse, SendGroupInvitationResponse,
  ResendGroupInvitationResponse, AcceptGroupInvitationResponse,
  AcceptMyGroupInvitationParams, ListMyGroupInvitationsResponse,
} from "@workspace/api-zod";
import { ensureFishingUser, findUserGroup, getSignedInUserId } from "../lib/fishingContext";
import { invitationState, INVITATION_COOLDOWN_MS, INVITATION_LIFETIME_MS } from "../lib/invitationState";
import { createGroupInvitationMessage } from "../lib/groupInvitationEmail";
import { getPublicWebOrigin } from "../lib/publicWebOrigin";

import { clerkClient } from "@clerk/express";

const router: IRouter = Router();
const connectors = new ReplitConnectors();

// Account-level invitations are scoped to the signed-in user's verified email, not the active group.
router.get("/me/invitations", async (req, res): Promise<void> => {
  const user = await ensureFishingUser(req);
  const userId = getSignedInUserId(req);
  if (!user || !userId) { res.status(401).json({ error: "Sign in to view your invitations" }); return; }
  const verifiedEmails = await getVerifiedInvitationEmails(userId);
  if (verifiedEmails.size === 0) { res.json(ListMyGroupInvitationsResponse.parse([])); return; }

  const [groupMembers, rows] = await Promise.all([
    db.select({ groupId: members.groupId }).from(members).where(eq(members.userId, userId)),
    db.select({
      id: invitations.id, groupId: invitations.groupId, groupName: groups.name,
      role: invitations.role, expiresAt: invitations.expiresAt,
      acceptedAt: invitations.acceptedAt, revokedAt: invitations.revokedAt,
    }).from(invitations).innerJoin(groups, eq(groups.id, invitations.groupId))
      .where(and(inArray(invitations.email, [...verifiedEmails]), isNull(invitations.acceptedAt), isNull(invitations.revokedAt)))
      .orderBy(desc(invitations.createdAt)),
  ]);
  const existingGroups = new Set(groupMembers.map(item => item.groupId));
  const now = new Date();
  const pending = rows
    .filter(row => !existingGroups.has(row.groupId) && invitationState(row, now) === "sent")
    .map(({ acceptedAt: _acceptedAt, revokedAt: _revokedAt, ...invitation }) => ({
      ...invitation, expiresAt: invitation.expiresAt.toISOString(),
    }));
  res.json(ListMyGroupInvitationsResponse.parse(pending));
});

router.post("/me/invitations/:invitationId/accept", async (req, res): Promise<void> => {
  const user = await ensureFishingUser(req);
  const userId = getSignedInUserId(req);
  if (!user || !userId) { res.status(401).json({ error: "Sign in to accept this invitation" }); return; }
  const params = AcceptMyGroupInvitationParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: "Invalid invitation" }); return; }
  const verifiedEmails = await getVerifiedInvitationEmails(userId);
  const outcome = await db.transaction(async tx => {
    const [lookup] = await tx.select({ groupId: invitations.groupId }).from(invitations)
      .where(eq(invitations.id, params.data.invitationId));
    if (!lookup) return { status: 404, data: { error: "Invitation not found" } };
    const [group] = await tx.select().from(groups).where(eq(groups.id, lookup.groupId)).for("update");
    if (!group?.ownerUserId) return { status: 410, data: { error: "This group is closed to invitations" } };
    const [invitation] = await tx.select().from(invitations)
      .where(eq(invitations.id, params.data.invitationId)).for("update");
    if (!invitation) return { status: 404, data: { error: "Invitation not found" } };
    if (!verifiedEmails.has(invitation.email)) {
      return { status: 403, data: { error: "Verify the email address that received this invitation in your account's email settings, then try again." } };
    }
    if (invitationState(invitation) !== "sent") {
      return { status: 410, data: { error: "This invitation has expired, was revoked, or was already used" } };
    }
    await tx.insert(members).values({ groupId: invitation.groupId, userId, role: invitation.role }).onConflictDoNothing();
    await tx.update(invitations).set({ acceptedAt: new Date() }).where(eq(invitations.id, invitation.id));
    return { status: 200, data: AcceptGroupInvitationResponse.parse({ groupId: invitation.groupId }) };
  });
  res.status(outcome.status).json(outcome.data);
});

// Every endpoint here is also behind workspace's requireAuth middleware.
router.use("/groups/current/invitations", async (req, res, next) => {
  const userId = getSignedInUserId(req);
  const context = userId ? await findUserGroup(userId, req.get("x-fishing-group-id")) : null;
  if (!context) { res.status(404).json({ error: "Select a group you belong to" }); return; }
  if (!["owner", "admin"].includes(context.membership.role)) {
    res.status(403).json({ error: "Only group admins can manage invitations" }); return;
  }
  res.locals.invitationContext = context;
  next();
});

router.get("/groups/current/invitations", async (_req, res): Promise<void> => {
  const context = res.locals.invitationContext as NonNullable<Awaited<ReturnType<typeof findUserGroup>>>;
  const rows = await db.select().from(invitations).where(eq(invitations.groupId, context.group.id))
    .orderBy(desc(invitations.createdAt));
  // Never expose token hashes or inviter account identifiers.
  res.json(ListGroupInvitationsResponse.parse(rows.map(row => ({
    id: row.id, email: row.email, role: row.role, state: invitationState(row),
    createdAt: row.createdAt.toISOString(), lastSentAt: row.lastSentAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(), acceptedAt: row.acceptedAt?.toISOString() ?? null,
    revokedAt: row.revokedAt?.toISOString() ?? null,
    resendAvailableAt: new Date(row.lastSentAt.getTime() + INVITATION_COOLDOWN_MS).toISOString(),
  }))));
});

router.post(["/groups/current/invitations", "/groups/current/invitations/:invitationId/resend"], async (req, res): Promise<void> => {
  const context = res.locals.invitationContext as NonNullable<Awaited<ReturnType<typeof findUserGroup>>>;
  const isResend = req.params.invitationId !== undefined;
  const params = ResendGroupInvitationParams.safeParse(req.params);
  const body = SendGroupInvitationBody.safeParse({
    ...req.body, email: typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : req.body?.email,
  });
  if ((isResend && !params.success) || (!isResend && !body.success)) {
    res.status(400).json({ error: "Enter a valid invitation, email and group role" }); return;
  }
  let publicWebOrigin: string;
  try { publicWebOrigin = getPublicWebOrigin(); }
  catch {
    res.status(503).json({ error: "Invitation emails are unavailable because the public web address is not configured correctly." }); return;
  }

  // Serialize all sends per group across processes, including the budget check
  // and the provider call. Lock invitation rows too, so accept/revoke cannot race.
  const outcome = await db.transaction(async tx => {
    // NO KEY UPDATE allows membership foreign-key checks while another request
    // accepts a different invitation, avoiding an inverse lock-order deadlock.
    await tx.select({ id: groups.id }).from(groups).where(eq(groups.id, context.group.id)).for("no key update");
    const now = new Date();
    const [existing] = isResend && params.success
      ? await tx.select().from(invitations).where(and(
        eq(invitations.id, params.data.invitationId), eq(invitations.groupId, context.group.id),
      )).for("update")
      : [];
    if (isResend && !existing) return { status: 404, data: { error: "Invitation not found in this group" } };
    if (existing && (existing.acceptedAt || existing.revokedAt)) {
      return { status: 409, data: { error: "Accepted or revoked invitations cannot be resent. Send a new invitation instead." } };
    }
    const email = existing?.email ?? (body.success ? body.data.email.trim().toLowerCase() : "");
    const role = existing?.role ?? (body.success ? body.data.role : "member");
    if (role !== "member" && role !== "admin") {
      return { status: 409, data: { error: "Invitation role is invalid. Revoke it and send a new invitation." } };
    }
    const [alreadyMember] = await tx.select({ id: members.id }).from(members)
      .innerJoin(users, eq(users.id, members.userId))
      .where(and(eq(members.groupId, context.group.id), eq(users.email, email))).limit(1);
    if (alreadyMember) return { status: 409, data: { error: "That person is already in this group" } };
    // Seed historical sends exactly once (stable event IDs) so enabling delivery
    // accounting never resets a group's budget. New invitations are also seeded
    // on the next send; count only events, not mutable invitation timestamps.
    const history = await tx.select({
      id: invitations.id, groupId: invitations.groupId, email: invitations.email, createdAt: invitations.createdAt,
    }).from(invitations).where(eq(invitations.groupId, context.group.id));
    if (history.length) await tx.insert(deliveries).values(history).onConflictDoNothing();
    const [recent] = await tx.select({ total: count() }).from(deliveries)
      .where(and(eq(deliveries.groupId, context.group.id), gte(deliveries.createdAt, new Date(now.getTime() - 3600000))));
    if (recent.total >= 30) {
      return { status: 429, data: { error: "This group has reached its limit of 30 invitation emails per hour. Try again later." } };
    }
    const [lastDelivery] = await tx.select().from(deliveries).where(and(
      eq(deliveries.groupId, context.group.id), eq(deliveries.email, email),
    )).orderBy(desc(deliveries.createdAt)).limit(1);
    const [lastInvite] = await tx.select().from(invitations).where(and(
      eq(invitations.groupId, context.group.id), eq(invitations.email, email),
    )).orderBy(desc(invitations.lastSentAt)).limit(1);
    const lastAttempt = Math.max(lastDelivery?.createdAt.getTime() ?? 0, lastInvite?.lastSentAt.getTime() ?? 0);
    if (now.getTime() - lastAttempt < INVITATION_COOLDOWN_MS) {
      return { status: 429, retryAfter: Math.ceil((lastAttempt + INVITATION_COOLDOWN_MS - now.getTime()) / 1000),
        data: { error: "Wait one minute between invitation emails to this address." } };
    }
    if (!isResend) {
      const all = await tx.select().from(invitations).where(and(
        eq(invitations.groupId, context.group.id), eq(invitations.email, email),
      ));
      if (all.some(row => ["sent", "expired"].includes(invitationState(row, now)))) {
        return { status: 409, data: { error: "This address already has an invitation. Resend or revoke it from the invitation list." } };
      }
    }
    const [attempt] = await tx.insert(deliveries).values({ groupId: context.group.id, email, createdAt: now }).returning();
    const token = randomBytes(32).toString("base64url");
    const tokenHash = createHash("sha256").update(token).digest("hex");
    const expiresAt = new Date(now.getTime() + INVITATION_LIFETIME_MS);
    const inviteUrl = `${publicWebOrigin}/sign-in?invite=${encodeURIComponent(token)}`;
    const raw = createGroupInvitationMessage({ to: email, groupName: context.group.name, role, inviteUrl, expiresAt });
    try {
      const response = await connectors.proxy("google-mail", "/gmail/v1/users/me/messages/send", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ raw }),
      });
      if (!response.ok) throw new Error(`Gmail send failed (${response.status})`);
    } catch {
      // Commit the attempt, but preserve the previous invitation/link on failure.
      req.log.warn("Could not send group invitation");
      return { status: 502, data: { error: "The invitation email could not be sent. No invitation was changed. Check the connected Gmail account and permissions." } };
    }
    const values = { tokenHash, expiresAt, lastSentAt: now };
    if (existing) await tx.update(invitations).set(values).where(eq(invitations.id, existing.id));
    else await tx.insert(invitations).values({
      ...values, id: attempt.id, groupId: context.group.id, email, role, invitedByUserId: getSignedInUserId(req)!,
    });
    const result = { email, role, expiresAt: expiresAt.toISOString() };
    return { status: isResend ? 200 : 201, data: isResend
      ? ResendGroupInvitationResponse.parse(result) : SendGroupInvitationResponse.parse(result) };
  });
  if (outcome.retryAfter) res.set("Retry-After", String(outcome.retryAfter));
  res.status(outcome.status).json(outcome.data);
});

router.delete("/groups/current/invitations/:invitationId", async (req, res): Promise<void> => {
  const params = RevokeGroupInvitationParams.safeParse(req.params);
  if (!params.success) { res.status(400).json({ error: "Invalid invitation" }); return; }
  const context = res.locals.invitationContext as NonNullable<Awaited<ReturnType<typeof findUserGroup>>>;
  const outcome = await db.transaction(async tx => {
    const [invitation] = await tx.select().from(invitations).where(and(
      eq(invitations.id, params.data.invitationId), eq(invitations.groupId, context.group.id),
    )).for("update");
    if (!invitation) return { status: 404, data: { error: "Invitation not found in this group" } };
    if (invitation.acceptedAt) return { status: 409, data: { error: "An accepted invitation cannot be revoked" } };
    if (!invitation.revokedAt) await tx.update(invitations).set({ revokedAt: new Date() }).where(eq(invitations.id, invitation.id));
    return { status: 204, data: undefined };
  });
  res.status(outcome.status).json(outcome.data);
});

router.post("/groups/invitations/accept", async (req, res): Promise<void> => {
  const user = await ensureFishingUser(req);
  const userId = getSignedInUserId(req);
  if (!user || !userId) { res.status(401).json({ error: "Sign in to accept this invitation" }); return; }
  // Membership authorization must use current verified identity-provider data,
  // never ensureFishingUser's display/profile claim or stored-email fallbacks.
  const verifiedEmails = await getVerifiedInvitationEmails(userId);
  const body = AcceptGroupInvitationBody.safeParse(req.body);
  if (!body.success) { res.status(400).json({ error: "Invitation link is invalid" }); return; }
  const tokenHash = createHash("sha256").update(body.data.token).digest("hex");
  const outcome = await db.transaction(async tx => {
    const [lookup] = await tx.select({ groupId: invitations.groupId }).from(invitations).where(eq(invitations.tokenHash, tokenHash));
    if (!lookup) return { status: 410, data: { error: "This invitation is no longer available" } };
    const [group] = await tx.select().from(groups).where(eq(groups.id, lookup.groupId)).for("update");
    if (!group?.ownerUserId) return { status: 410, data: { error: "This group is closed to invitations" } };
    const [invitation] = await tx.select().from(invitations).where(eq(invitations.tokenHash, tokenHash)).for("update");
    if (!invitation || invitationState(invitation) !== "sent") {
      return { status: 410, data: { error: "This invitation has expired, was revoked, was replaced, or was already used" } };
    }
    if (!verifiedEmails.has(invitation.email)) {
      return { status: 403, data: { error: "Verify the email address that received this invitation in your account's email settings, then try again." } };
    }
    await tx.insert(members).values({ groupId: invitation.groupId, userId, role: invitation.role }).onConflictDoNothing();
    await tx.update(invitations).set({ acceptedAt: new Date() }).where(eq(invitations.id, invitation.id));
    return { status: 200, data: AcceptGroupInvitationResponse.parse({ groupId: invitation.groupId }) };
  });
  res.status(outcome.status).json(outcome.data);
});

async function getVerifiedInvitationEmails(userId: string): Promise<Set<string>> {
  const identity = await clerkClient.users.getUser(userId);
  return new Set(identity.emailAddresses
    .filter(address => address.verification?.status === "verified")
    .map(address => address.emailAddress.trim().toLowerCase()));
}

export default router;
