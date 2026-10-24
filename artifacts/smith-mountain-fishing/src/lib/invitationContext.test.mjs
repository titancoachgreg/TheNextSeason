import assert from "node:assert/strict";
import test from "node:test";
import { resolvePendingInvitation } from "./invitationContext.ts";
test("email invitation survives auth subroutes and sign-up switching", () => {
  assert.equal(resolvePendingInvitation("?invite=email-code_123", null), "email-code_123");
  assert.equal(resolvePendingInvitation("", "email-code_123"), "email-code_123");
  assert.equal(resolvePendingInvitation("?token=legacy_code", null), "legacy_code");
});
test("a new link replaces old context and malformed links never revive old invitations", () => {
  assert.equal(resolvePendingInvitation("?invite=new_code", "old_code"), "new_code");
  assert.equal(resolvePendingInvitation("?invite=", "old_code"), null);
  assert.equal(resolvePendingInvitation("?invite=%3Cscript%3E", "old_code"), null);
  assert.equal(resolvePendingInvitation(`?invite=${"a".repeat(201)}`, "old_code"), null);
});
