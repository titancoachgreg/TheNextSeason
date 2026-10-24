import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { after, before, test } from "node:test";
import express from "express";
import { inArray } from "drizzle-orm";
import { db, pool, fishingUsersTable as users, fishingGroupsTable as groups, fishingGroupMembersTable as members } from "@workspace/db";
import router from "../routes/locations";

const owner = `user_test_${randomUUID()}`, member = `user_test_${randomUUID()}`, outsider = `user_test_${randomUUID()}`;
const groupId = randomUUID(), otherGroupId = randomUUID();
let server: ReturnType<ReturnType<typeof express>["listen"]>;
let base: string;
let locationId: string;
type Spot = { id: string; icon: string; name: string; notes: string | null };
before(async () => {
  await db.insert(users).values([owner, member, outsider].map(id => ({ id, displayName: "Synthetic icon test", email: `${id}@example.com` })));
  await db.insert(groups).values([
    { id: groupId, ownerUserId: owner, name: "Icon fixture", inviteCode: randomUUID() },
    { id: otherGroupId, ownerUserId: outsider, name: "Other icon fixture", inviteCode: randomUUID() },
  ]);
  await db.insert(members).values([
    { groupId, userId: owner, role: "owner" }, { groupId, userId: member, role: "member" },
    { groupId: otherGroupId, userId: outsider, role: "owner" },
  ]);
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { Object.assign(req, { auth: Object.assign(() => ({ userId: req.get("x-test-user") ?? null, tokenType: "session_token" }), { [Symbol.for("@clerk/express.auth")]: true }) }); next(); });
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
    await db.delete(members).where(inArray(members.groupId, [groupId, otherGroupId]));
    await db.delete(groups).where(inArray(groups.id, [groupId, otherGroupId]));
    await db.delete(users).where(inArray(users.id, [owner, member, outsider]));
  } finally { await pool.end(); }
});
function request(path: string, method = "GET", body?: object, user = owner, group = groupId) {
  return fetch(`${base}${path}`, { method, headers: { "Content-Type": "application/json", "x-test-user": user, "x-fishing-group-id": group }, ...(body ? { body: JSON.stringify(body) } : {}) });
}
const data = { name: "Synthetic spot", latitude: 37.07, longitude: -79.6, notes: "Preserve this note" };
test("persists all five icons and defaults old clients to a generic pin", async () => {
  for (const icon of ["pin", "home", "star", "anchor", "tent"]) {
    const response = await request("/locations", "POST", { ...data, icon });
    assert.equal(response.status, 201, await response.clone().text());
    const spot = await response.json() as Spot;
    assert.equal(spot.icon, icon);
    if (icon === "home") locationId = spot.id;
  }
  const legacy = await request("/locations", "POST", data);
  assert.equal((await legacy.json() as Spot).icon, "pin");
  const spots = await (await request("/locations")).json() as Spot[];
  assert.equal(spots.length, 6);
  assert.ok(["pin", "home", "star", "anchor", "tent"].every(icon => spots.some(spot => spot.icon === icon)));
});
test("editing the icon preserves the spot, while other edits preserve its icon", async () => {
  const changed = await request(`/locations/${locationId}`, "PATCH", { icon: "star" });
  assert.equal(changed.status, 200);
  const spot = await changed.json() as Spot;
  assert.equal(spot.icon, "star");
  assert.equal(spot.notes, data.notes);
  assert.equal(spot.name, data.name);
  const renamed = await request(`/locations/${locationId}`, "PATCH", { name: "Renamed synthetic spot" });
  assert.equal((await renamed.json() as Spot).icon, "star");
});
test("rejects catch/fish icons for saved spots and retains creator/admin and group boundaries", async () => {
  assert.equal((await request("/locations", "POST", { ...data, icon: "fish" })).status, 400);
  assert.equal((await request(`/locations/${locationId}`, "PATCH", { icon: "fish" })).status, 400);
  assert.equal((await request(`/locations/${locationId}`, "PATCH", { icon: "tent" }, member)).status, 403);
  assert.equal((await request(`/locations/${locationId}`, "PATCH", { icon: "tent" }, outsider, otherGroupId)).status, 404);
  const mine = await (await request("/locations", "POST", { ...data, icon: "tent" }, member)).json() as Spot;
  assert.equal((await request(`/locations/${mine.id}`, "PATCH", { icon: "anchor" })).status, 200);
  assert.equal((await request(`/locations/${mine.id}`, "DELETE", undefined, member)).status, 204);
  assert.equal((await fetch(`${base}/locations`)).status, 401);
});
