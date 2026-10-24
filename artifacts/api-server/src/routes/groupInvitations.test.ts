import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { after, before, mock, test } from "node:test";
import express from "express";
import { clerkClient } from "@clerk/express";
import { ReplitConnectors } from "@replit/connectors-sdk";
import { and, eq } from "drizzle-orm";
import {
  db, pool, fishingUsersTable as users, fishingGroupsTable as groups,
  fishingGroupMembersTable as members, fishingGroupInvitationsTable as invitations,
  fishingInvitationDeliveriesTable as deliveries,
} from "@workspace/db";
import router from "./groupInvitations";
import { requireAuth } from "../middlewares/requireAuth";
import { getPublicWebOrigin } from "../lib/publicWebOrigin";

// Real PostgreSQL and real HTTP handlers; only identity/provider calls are stubbed.
// All fixtures belong to isolated groups and are removed at the end.
const suffix = randomUUID();
const owner = `invitation-owner-${suffix}`;
const member = `invitation-member-${suffix}`;
const outsider = `invitation-outsider-${suffix}`;
const recipient = `invitation-recipient-${suffix}`;
const recipientEmail = `${recipient}@example.com`;
const groupId = randomUUID();
const otherGroupId = randomUUID();
const userIds = [owner, member, outsider, recipient];
const sentEmails: string[] = [];
let providerFails = false;
let identityIsVerified = true;
let base: string;
let server: ReturnType<ReturnType<typeof express>["listen"]>;
const hash = (token: string) => createHash("sha256").update(token).digest("hex");

before(async () => {
  mock.method(clerkClient.users, "getUser", async (id: string) => ({
    id, firstName: "Invitation", lastName: "Tester", primaryEmailAddressId: "primary",
    emailAddresses: [{ id: "primary", emailAddress: `${id}@example.com`, verification: { status: identityIsVerified ? "verified" : "unverified" } }],
  }));
  mock.method(ReplitConnectors.prototype, "proxy", async (_connector: string, _path: string, init: { body: string }) => {
    if (providerFails) throw new Error("Simulated delivery failure");
    const { raw } = JSON.parse(init.body);
    const message = Buffer.from(raw, "base64url").toString();
    const plainPart = message.match(/Content-Type: text\/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n([\s\S]*?)\r\n--/);
    assert.ok(plainPart, "Invitation email includes the branded multipart template and a text fallback");
    sentEmails.push(Buffer.from(plainPart[1].replace(/\r\n/g, ""), "base64").toString());
    return { ok: true };
  });
  await db.insert(users).values(userIds.map(id => ({ id, email: `${id}@example.com`, displayName: "Invitation test" })));
  await db.insert(groups).values([
    { id: groupId, ownerUserId: owner, name: "Invitation test", inviteCode: randomUUID() },
    { id: otherGroupId, ownerUserId: outsider, name: "Other invitation test", inviteCode: randomUUID() },
  ]);
  await db.insert(members).values([
    { groupId, userId: owner, role: "owner" }, { groupId, userId: member, role: "member" },
    { groupId: otherGroupId, userId: outsider, role: "owner" },
  ]);
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    // Match the SDK's branded auth handler without accepting fixture headers in
    // the application itself. This middleware exists only in this test server.
    Object.assign(req, { auth: Object.assign(
      () => ({
        userId: req.get("x-test-user") ?? null, tokenType: "session_token",
        sessionClaims: { email: recipientEmail, email_address: recipientEmail },
      }),
      { [Symbol.for("@clerk/express.auth")]: true },
    ) });
    req.log = { warn() {} } as unknown as typeof req.log;
    next();
  });
  app.use(requireAuth, router);
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  base = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  if (server) await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  try {
    for (const id of [groupId, otherGroupId]) {
      await db.delete(members).where(eq(members.groupId, id));
      await db.delete(groups).where(eq(groups.id, id));
    }
    for (const id of userIds) await db.delete(users).where(eq(users.id, id));
  } finally {
    mock.restoreAll();
    await pool.end();
  }
});

async function request(path = "", method = "GET", user: string | null = owner, body?: object, selectedGroup = groupId) {
  const url = path.startsWith("/me/")
    ? `${base}${path}`
    : `${base}/groups/${path.startsWith("accept") ? "invitations/accept" : `current/invitations${path}`}`;
  return fetch(url, {
    method, headers: {
      "Content-Type": "application/json", "x-fishing-group-id": selectedGroup,
      // Deliberately hostile headers must never control emailed destinations.
      "x-forwarded-host": "attacker.example", "host": "forged-host.example",
      ...(user ? { "x-test-user": user } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function seed(token: string, extra: Partial<typeof invitations.$inferInsert> = {}) {
  const [row] = await db.insert(invitations).values({
    groupId, email: recipientEmail, invitedByUserId: owner, role: "admin", tokenHash: hash(token),
    createdAt: new Date(Date.now() - 7200000), lastSentAt: new Date(Date.now() - 120000),
    expiresAt: new Date(Date.now() + 86400000), ...extra,
  }).returning();
  return row;
}

test("users can see and accept invitations from any group through their verified email", async () => {
  const currentGroupToken = `inbox-current-${randomUUID()}`;
  const otherGroupToken = `inbox-other-${randomUUID()}`;
  const expiredToken = `inbox-expired-${randomUUID()}`;
  await seed(currentGroupToken, { role: "member" });
  const other = await seed(otherGroupToken, { groupId: otherGroupId, invitedByUserId: outsider });
  await seed(expiredToken, { groupId: otherGroupId, invitedByUserId: outsider, expiresAt: new Date(Date.now() - 1000) });

  identityIsVerified = false;
  const unverified = await request("/me/invitations", "GET", recipient);
  assert.equal(unverified.status, 200);
  assert.deepEqual(await unverified.json(), []);
  assert.equal((await request(`/me/invitations/${other.id}/accept`, "POST", recipient)).status, 403);
  identityIsVerified = true;

  const list = await request("/me/invitations", "GET", recipient);
  assert.equal(list.status, 200);
  const pending = await list.json() as Array<{ id: string; groupId: string; groupName: string; role: string; tokenHash?: string }>;
  assert.equal(pending.length, 2);
  assert.ok(pending.every(item => !("tokenHash" in item)));
  assert.ok(pending.some(item => item.groupId === otherGroupId && item.groupName === "Other invitation test" && item.role === "admin"));

  const wrongRecipient = await request(`/me/invitations/${other.id}/accept`, "POST", member);
  assert.equal(wrongRecipient.status, 403);
  const accepted = await request(`/me/invitations/${other.id}/accept`, "POST", recipient);
  assert.equal(accepted.status, 200, await accepted.clone().text());
  assert.deepEqual(await accepted.json(), { groupId: otherGroupId });
  const [membership] = await db.select().from(members).where(and(eq(members.groupId, otherGroupId), eq(members.userId, recipient)));
  assert.equal(membership.role, "admin");
  const remaining = await request("/me/invitations", "GET", recipient);
  assert.deepEqual(await remaining.json(), [{
    id: pending.find(item => item.groupId === groupId)?.id,
    groupId, groupName: "Invitation test", role: "member",
    expiresAt: (await db.select().from(invitations).where(eq(invitations.id, pending.find(item => item.groupId === groupId)!.id)))[0].expiresAt.toISOString(),
  }]);
  assert.equal((await request(`/me/invitations/${other.id}/accept`, "POST", recipient)).status, 410);
});

test("invitation management lifecycle, privacy, throttling and invalid-link protection", async t => {
  await t.test("rejects signed-out users, members and unrelated groups", async () => {
    assert.equal((await request("", "GET", null)).status, 401);
    assert.equal((await request("", "GET", member)).status, 403);
    assert.equal((await request("", "GET", outsider)).status, 404);
    assert.equal((await request("", "GET", owner, undefined, otherGroupId)).status, 404);
    assert.equal((await request("", "POST", member, { email: "test@example.com", role: "admin" })).status, 403);
  });
  let resendId: string;
  await t.test("lists all states without tokens and prevents cross-group changes", async () => {
    const pending = await seed(`pending-${suffix}`);
    resendId = pending.id;
    await seed(`expired-${suffix}`, { expiresAt: new Date(0) });
    await seed(`revoked-${suffix}`, { revokedAt: new Date() });
    await seed(`accepted-${suffix}`, { acceptedAt: new Date() });
    const response = await request();
    assert.equal(response.status, 200);
    const rows = await response.json() as { state: string }[];
    assert.deepEqual(new Set(rows.map((row: { state: string }) => row.state)), new Set(["sent", "expired", "revoked", "accepted"]));
    assert.ok(rows.every((row: object) => !("tokenHash" in row) && !("invitedByUserId" in row)));
    assert.equal((await request(`/${pending.id}`, "DELETE", outsider, undefined, otherGroupId)).status, 404);
    assert.equal((await request(`/${pending.id}/resend`, "POST", outsider, undefined, otherGroupId)).status, 404);
    assert.equal((await request(`/${pending.id}`, "DELETE", member)).status, 403);
  });
  await t.test("expired, revoked and accepted links never add membership", async () => {
    for (const prefix of ["expired", "revoked", "accepted"]) {
      assert.equal((await request("accept", "POST", recipient, { token: `${prefix}-${suffix}` })).status, 410);
    }
    assert.equal((await db.select().from(members).where(and(eq(members.groupId, groupId), eq(members.userId, recipient)))).length, 0);
  });
  await t.test("resend replaces token, renews expiry, preserves role and enforces recipient cooldown", async () => {
    assert.equal((await request(`/${resendId}/resend`, "POST")).status, 200);
    const [updated] = await db.select().from(invitations).where(eq(invitations.id, resendId));
    assert.notEqual(updated.tokenHash, hash(`pending-${suffix}`));
    assert.equal(updated.role, "admin");
    assert.ok(updated.expiresAt.getTime() > Date.now() + 6 * 86400000);
    assert.equal((await request("accept", "POST", recipient, { token: `pending-${suffix}` })).status, 410);
    assert.equal((await request(`/${resendId}/resend`, "POST")).status, 429);
    assert.equal((await request("", "POST", owner, { email: recipientEmail, role: "member" })).status, 429);
    assert.equal(sentEmails.length, 1);
    const link = new URL(sentEmails[0].match(/https:\/\/\S+/)![0]);
    assert.equal(link.origin, getPublicWebOrigin());
    assert.equal(link.pathname, "/sign-in");
    assert.ok(link.searchParams.get("invite"));
  });
  await t.test("revocation blocks the newly emailed token and cannot affect accepted invitations", async () => {
    const token = new URL(sentEmails[0].match(/https:\/\/\S+/)![0]).searchParams.get("invite");
    assert.ok(token && token.length >= 32);
    assert.equal((await request(`/${resendId}`, "DELETE")).status, 204);
    assert.equal((await request("accept", "POST", recipient, { token })).status, 410);
    assert.equal((await request(`/${resendId}/resend`, "POST")).status, 409);
    const [accepted] = await db.select().from(invitations).where(eq(invitations.tokenHash, hash(`accepted-${suffix}`)));
    assert.equal((await request(`/${accepted.id}`, "DELETE")).status, 409);
  });
  await t.test("failed delivery preserves an expired invitation and still consumes cooldown", async () => {
    const failed = await seed(`failed-${suffix}`, { email: `failed-${suffix}@example.com`, expiresAt: new Date(0) });
    providerFails = true;
    assert.equal((await request(`/${failed.id}/resend`, "POST")).status, 502);
    providerFails = false;
    const [unchanged] = await db.select().from(invitations).where(eq(invitations.id, failed.id));
    assert.equal(unchanged.tokenHash, failed.tokenHash);
    assert.equal(unchanged.expiresAt.getTime(), 0);
    assert.equal((await request(`/${failed.id}/resend`, "POST")).status, 429);
  });
  await t.test("accepts a valid link exactly once, including concurrent requests", async () => {
    await seed(`valid-${suffix}`);
    // Both profile-claim fallbacks match the invitation, but the identity
    // provider has not verified email ownership. Neither may authorize a join.
    identityIsVerified = false;
    try {
      assert.equal((await request("accept", "POST", recipient, { token: `valid-${suffix}` })).status, 403);
      assert.equal((await db.select().from(members).where(and(eq(members.groupId, groupId), eq(members.userId, recipient)))).length, 0);
      const [unused] = await db.select().from(invitations).where(eq(invitations.tokenHash, hash(`valid-${suffix}`)));
      assert.equal(unused.acceptedAt, null);
    } finally { identityIsVerified = true; }
    assert.equal((await request("accept", "POST", member, { token: `valid-${suffix}` })).status, 403);
    const responses = await Promise.all([request("accept", "POST", recipient, { token: `valid-${suffix}` }),
      request("accept", "POST", recipient, { token: `valid-${suffix}` })]);
    assert.deepEqual(responses.map(r => r.status).sort(), [200, 410]);
    const rows = await db.select().from(members).where(and(eq(members.groupId, groupId), eq(members.userId, recipient)));
    assert.equal(rows.length, 1);
    assert.equal(rows[0].role, "admin");
  });
  await t.test("admins can send new invitations; duplicate invitations do not send again", async () => {
    const email = `created-${suffix}@example.com`;
    assert.equal((await request("", "POST", recipient, { email: ` ${email.toUpperCase()} `, role: "member" })).status, 201);
    const emailedLink = new URL(sentEmails.at(-1)!.match(/https:\/\/\S+/)![0]);
    assert.equal(emailedLink.origin, getPublicWebOrigin());
    assert.equal(emailedLink.pathname, "/sign-in");
    assert.ok(emailedLink.searchParams.get("invite"));
    const [row] = await db.select().from(invitations).where(and(eq(invitations.groupId, groupId), eq(invitations.email, email)));
    assert.equal(row.role, "member");
    assert.equal((await request("", "POST", recipient, { email, role: "member" })).status, 429);
    await db.update(invitations).set({ lastSentAt: new Date(0) }).where(eq(invitations.id, row.id));
    await db.update(deliveries).set({ createdAt: new Date(0) }).where(eq(deliveries.id, row.id));
    assert.equal((await request("", "POST", recipient, { email, role: "member" })).status, 409);
  });
  await t.test("an expired invitation can be resent; concurrent resends send only once", async () => {
    const row = await seed(`renew-expired-${suffix}`, { email: `renew-${suffix}@example.com`, expiresAt: new Date(0) });
    const before = sentEmails.length;
    const responses = await Promise.all([request(`/${row.id}/resend`, "POST"), request(`/${row.id}/resend`, "POST")]);
    assert.deepEqual(responses.map(r => r.status).sort(), [200, 429]);
    assert.equal(sentEmails.length, before + 1);
    const [renewed] = await db.select().from(invitations).where(eq(invitations.id, row.id));
    assert.ok(renewed.expiresAt.getTime() > Date.now() + 6 * 86400000);
  });
  await t.test("30 group email attempts block additional sends and resends", async () => {
    await db.insert(deliveries).values(Array.from({ length: 30 }, (_, i) => ({
      groupId, email: `budget-${i}-${suffix}@example.com`,
    })));
    assert.equal((await request("", "POST", owner, { email: `new-${suffix}@example.com`, role: "member" })).status, 429);
    const budget = await seed(`budget-${suffix}`, { email: `resend-budget-${suffix}@example.com` });
    assert.equal((await request(`/${budget.id}/resend`, "POST")).status, 429);
  });
});
