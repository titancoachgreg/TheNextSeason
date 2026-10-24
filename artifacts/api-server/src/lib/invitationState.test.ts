import assert from "node:assert/strict";
import test from "node:test";
import { invitationState } from "./invitationState";

test("only unaccepted, unrevoked, unexpired invitations are sent", () => {
  const now = new Date("2026-10-24T12:00:00Z");
  const pending = { expiresAt: new Date(now.getTime() + 1), acceptedAt: null, revokedAt: null };
  assert.equal(invitationState(pending, now), "sent");
  assert.equal(invitationState({ ...pending, expiresAt: now }, now), "expired");
  assert.equal(invitationState({ ...pending, revokedAt: now }, now), "revoked");
  assert.equal(invitationState({ ...pending, acceptedAt: now }, now), "accepted");
  assert.equal(invitationState({ ...pending, expiresAt: new Date(0), revokedAt: now }, now), "revoked");
  assert.equal(invitationState({ ...pending, expiresAt: new Date(0), acceptedAt: now }, now), "accepted");
});
