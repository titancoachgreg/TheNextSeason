import assert from "node:assert/strict";
import test from "node:test";
import { createGroupInvitationMessage, renderGroupInvitationEmail } from "./groupInvitationEmail";

const invitation = {
  groupName: "The Weekend Crew",
  role: "member" as const,
  inviteUrl: "https://example.com/sign-in?invite=preview&source=email",
  expiresAt: new Date("2026-10-30T18:00:00Z"),
};

test("invitation includes branded HTML, role, expiry, join instructions and text fallback", () => {
  const email = renderGroupInvitationEmail(invitation);
  for (const value of ["The Next Season", "FISHING", "The Weekend Crew", "Sign in &amp; join the group", "Invited role: Member", "October 30, 2026", "UTC", "email address that received this invitation", "multiple groups"]) {
    assert.ok(email.html.includes(value), value);
  }
  assert.ok(email.text.includes(invitation.inviteUrl));
  assert.ok(email.text.includes("code will be filled in automatically"));
  assert.ok(email.html.includes("code will be filled in automatically"));
  assert.ok(email.text.includes("as a member"));
  assert.ok(email.text.includes("expires on"));
  assert.match(email.html, /max-width:600px/);
  assert.doesNotMatch(email.html, /<script|<img|display:\s*(flex|grid)/);
});

test("group names and invitation URLs are escaped; admin copy matches the assigned role", () => {
  const email = renderGroupInvitationEmail({ ...invitation, groupName: '<img src=x onerror="alert(1)"> & Crew', role: "admin" });
  assert.ok(email.html.includes("&lt;img"));
  assert.ok(email.html.includes("&amp; Crew"));
  assert.ok(email.html.includes("&amp;source=email"));
  assert.ok(email.html.includes("Invited role: Admin"));
  assert.ok(email.text.includes("as an admin"));
  assert.doesNotMatch(email.html, /<img/);
  assert.throws(() => renderGroupInvitationEmail({ ...invitation, inviteUrl: "javascript:alert(1)" }));
});

test("Gmail MIME carries identical UTF-8 text and HTML alternatives with folded subject and base64 lines", () => {
  const input = { ...invitation, groupName: "釣り🎣".repeat(20), to: "test@example.com" };
  const email = renderGroupInvitationEmail(input);
  const message = Buffer.from(createGroupInvitationMessage(input), "base64url").toString("utf8");
  assert.match(message, /Content-Type: multipart\/alternative/);
  const subjectHeader = message.match(/Subject: ([\s\S]*?)\r\nMIME-Version/)![1];
  const subjectWords = subjectHeader.match(/=\?UTF-8\?B\?[^?]+\?=/g)!;
  assert.ok(subjectWords.every(word => word.length <= 75));
  assert.equal(subjectWords.map(word => Buffer.from(word.slice(10, -2), "base64").toString("utf8")).join(""), email.subject);
  const parts = [...message.matchAll(/Content-Transfer-Encoding: base64\r\n\r\n([\s\S]*?)\r\n--/g)];
  assert.equal(parts.length, 2);
  assert.equal(Buffer.from(parts[0][1], "base64").toString("utf8"), email.text);
  assert.equal(Buffer.from(parts[1][1], "base64").toString("utf8"), email.html);
  assert.ok(parts.every(part => part[1].split("\r\n").every(line => line.length <= 76)));
  assert.throws(() => createGroupInvitationMessage({ ...input, to: "test@example.com\r\nBcc: other@example.com" }));
});
