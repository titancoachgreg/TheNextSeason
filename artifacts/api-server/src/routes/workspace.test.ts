import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { after, before, test } from "node:test";
import express from "express";
import { LeaveCurrentGroupResponse } from "@workspace/api-zod";
import { and, eq, inArray } from "drizzle-orm";
import {
  db, pool, fishingUsersTable as users, fishingGroupsTable as groups,
  fishingGroupMembersTable as members, fishingSavedLocationsTable as locations,
} from "@workspace/db";
import router from "./workspace";

// Exercise real HTTP handlers and PostgreSQL transactions. Identity is injected
// only in this isolated test server; production still uses Clerk middleware.
const suffix = randomUUID();
const owner = `ownership-owner-${suffix}`;
const member = `ownership-member-${suffix}`;
const admin = `ownership-admin-${suffix}`;
const outsider = `ownership-outsider-${suffix}`;
const userIds = [owner, member, admin, outsider];
const fixtureGroups: string[] = [];
let server: ReturnType<ReturnType<typeof express>["listen"]>;
let base: string;

before(async () => {
  await db.insert(users).values(userIds.map(id => ({ id, email: `${id}@example.com`, displayName: "Ownership tester" })));
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    Object.assign(req, { auth: Object.assign(
      () => ({ userId: req.get("x-test-user") ?? null, tokenType: "session_token", sessionClaims: {} }),
      { [Symbol.for("@clerk/express.auth")]: true },
    ) });
    next();
  });
  app.use(router);
  server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  base = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  if (server) await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  try {
    if (fixtureGroups.length) {
      await db.delete(locations).where(inArray(locations.groupId, fixtureGroups));
      await db.delete(members).where(inArray(members.groupId, fixtureGroups));
      await db.delete(groups).where(inArray(groups.id, fixtureGroups));
    }
    await db.delete(users).where(inArray(users.id, userIds));
  } finally {
    await pool.end();
  }
});

async function fixture(crew = true) {
  const id = randomUUID();
  fixtureGroups.push(id);
  await db.insert(groups).values({ id, ownerUserId: owner, name: "Ownership test", inviteCode: randomUUID() });
  await db.insert(members).values([
    { groupId: id, userId: owner, role: "owner" as const },
    ...(crew ? [
      { groupId: id, userId: member, role: "member" as const },
      { groupId: id, userId: admin, role: "admin" as const },
    ] : []),
  ]);
  return id;
}

function request(groupId: string, action: string, actor: string | null, body?: object, method = "POST", selectedGroup = groupId) {
  return fetch(`${base}/groups/current${action}`, {
    method, headers: {
      "Content-Type": "application/json", "x-fishing-group-id": selectedGroup,
      ...(actor ? { "x-test-user": actor } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
}

async function assertOwner(groupId: string, expected: string) {
  const [group] = await db.select().from(groups).where(eq(groups.id, groupId));
  const owners = await db.select().from(members).where(and(eq(members.groupId, groupId), eq(members.role, "owner")));
  assert.equal(group.ownerUserId, expected);
  assert.deepEqual(owners.map(row => row.userId), [expected]);
}

test("leaving and transferring require sign-in, explicit group selection and membership", async () => {
  const id = await fixture();
  for (const action of ["/leave", "/ownership"]) {
    const body = { groupId: id, memberId: member };
    assert.equal((await request(id, action, null, body)).status, 401);
    assert.equal((await request(id, action, outsider, body)).status, 404);
    assert.equal((await request(id, action, owner, body, "POST", randomUUID())).status, 400);
    assert.equal((await request(id, action, owner, {})).status, 400);
  }
  await assertOwner(id, owner);
});

test("sole owners cannot leave or bypass ownership protection using role/removal routes", async () => {
  const id = await fixture(false);
  assert.equal((await request(id, "/leave", owner, { groupId: id })).status, 409);
  assert.equal((await request(id, "/ownership", owner, { groupId: id, memberId: outsider })).status, 404);
  assert.equal((await request(id, "/ownership", owner, { groupId: id, memberId: owner })).status, 400);
  assert.equal((await request(id, `/members/${owner}/role`, owner, { role: "member" }, "PATCH")).status, 403);
  assert.equal((await request(id, `/members/${owner}`, owner, undefined, "DELETE")).status, 403);
  await assertOwner(id, owner);
});

test("only the owner can transfer, only to an existing member; roles and owner ID stay consistent", async () => {
  const id = await fixture();
  for (const actor of [admin, member]) {
    assert.equal((await request(id, "/ownership", actor, { groupId: id, memberId: owner })).status, 403);
  }
  assert.equal((await request(id, "/ownership", owner, { groupId: id, memberId: outsider })).status, 404);
  assert.equal((await request(id, "/ownership", owner, { groupId: id, memberId: member })).status, 204);
  await assertOwner(id, member);
  const [previous] = await db.select().from(members).where(and(eq(members.groupId, id), eq(members.userId, owner)));
  assert.equal(previous.role, "admin");
  assert.equal((await request(id, "/ownership", owner, { groupId: id, memberId: admin })).status, 403);
  assert.equal((await request(id, "/leave", member, { groupId: id })).status, 409);
  assert.equal((await request(id, "/leave", owner, { groupId: id })).status, 200);
  assert.equal((await request(id, "", owner, undefined, "GET")).status, 404);
  await assertOwner(id, member);
});

test("members and admins can leave, select another membership, and preserve shared locations", async () => {
  const id = await fixture();
  const other = await fixture();
  const [location] = await db.insert(locations).values({
    groupId: id, name: "Shared test location", latitude: 37, longitude: -79, createdByUserId: member,
  }).returning();
  for (const actor of [member, admin]) {
    const response = await request(id, "/leave", actor, { groupId: id });
    assert.equal(response.status, 200);
    const { nextGroupId } = LeaveCurrentGroupResponse.parse(await response.json());
    assert.notEqual(nextGroupId, id);
    assert.ok(nextGroupId);
    const [next] = await db.select().from(members).where(and(eq(members.groupId, nextGroupId), eq(members.userId, actor)));
    assert.ok(next);
    assert.equal((await request(id, "", actor, undefined, "GET")).status, 404);
    assert.equal((await request(id, "/leave", actor, { groupId: id })).status, 404);
    assert.equal((await request(other, "", actor, undefined, "GET")).status, 200);
  }
  assert.equal((await db.select().from(locations).where(eq(locations.id, location.id))).length, 1);
  await assertOwner(id, owner);
});

test("leaving the last joined group returns no next group", async () => {
  const id = await fixture();
  // This user is deliberately in exactly one group.
  await db.insert(members).values({ groupId: id, userId: outsider, role: "member" });
  const response = await request(id, "/leave", outsider, { groupId: id });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { nextGroupId: null });
});

test("concurrent ownership transfers cannot both succeed", async () => {
  const id = await fixture();
  const results = await Promise.all([member, admin].map(memberId => request(id, "/ownership", owner, { groupId: id, memberId })));
  assert.deepEqual(results.map(response => response.status).sort(), [204, 403]);
  await assertOwner(id, results[0].status === 204 ? member : admin);
});

test("transfer racing with leave, role change or removal cannot orphan or demote the new owner", async () => {
  for (const action of ["/leave", `/members/${member}/role`, `/members/${member}`]) {
    const id = await fixture();
    const transfer = request(id, "/ownership", owner, { groupId: id, memberId: member });
    const competing = action === "/leave"
      ? request(id, action, member, { groupId: id })
      : request(id, action, owner, action.endsWith("/role") ? { role: "admin" } : undefined, action.endsWith("/role") ? "PATCH" : "DELETE");
    const [result] = await Promise.all([transfer, competing]);
    assert.ok([204, 404].includes(result.status));
    await assertOwner(id, result.status === 204 ? member : owner);
  }
});
