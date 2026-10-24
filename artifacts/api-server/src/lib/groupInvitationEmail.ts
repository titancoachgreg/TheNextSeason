import { randomBytes } from "node:crypto";

type InvitationEmail = {
  groupName: string;
  role: "member" | "admin";
  inviteUrl: string;
  expiresAt: Date;
};

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]!);
}

export function renderGroupInvitationEmail(input: InvitationEmail) {
  const url = new URL(input.inviteUrl);
  if (url.protocol !== "https:" && url.protocol !== "http:") throw new Error("Invalid invitation URL");
  const group = escapeHtml(input.groupName);
  const link = escapeHtml(url.toString());
  const role = input.role === "admin" ? "Admin" : "Member";
  const expiry = new Intl.DateTimeFormat("en-US", {
    dateStyle: "long", timeStyle: "short", timeZone: "UTC",
  }).format(input.expiresAt) + " UTC";
  const permissions = input.role === "admin"
    ? "As an admin, you can invite anglers and help manage the group."
    : "As a member, you can log catches and explore your crew’s catches and saved spots.";
  const subject = `Join ${input.groupName} on The Next Season Fishing`;
  const text = [
    "THE NEXT SEASON FISHING",
    "",
    "You’re invited to the crew.",
    `Join ${input.groupName} as ${input.role === "admin" ? "an admin" : "a member"}.`,
    permissions,
    "",
    "Sign in and join the group:",
    url.toString(),
    "",
    "Sign in or create an account using the email address that received this invitation. Your invitation code will be filled in automatically. Then accept the invitation to join the group.",
    `This invitation expires on ${expiry}.`,
    "",
    "Your account can belong to more than one group. Joining this crew won’t remove you from any others.",
    "If you weren’t expecting this invitation, you can safely ignore it.",
    "",
    "For the ones who always say “one more cast.”",
    "The Next Season Fishing",
  ].join("\n");
  // Tables, inline styles and a text-only wordmark avoid image blocking and
  // unsupported layout features in Outlook, Gmail and other email clients.
  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light"><title>The Next Season Fishing — Group invitation</title></head>
<body style="margin:0;padding:0;background-color:#f3efe4;color:#183f45;font-family:Arial,Helvetica,sans-serif;-webkit-text-size-adjust:100%;">
<div style="display:none;font-size:1px;line-height:1px;color:#f3efe4;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;">Your invitation to ${group} is here. Join your crew on The Next Season Fishing.</div>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#f3efe4;">
<tr><td align="center" style="padding:32px 12px;">
<!--[if mso]><table role="presentation" width="600" cellspacing="0" cellpadding="0" border="0"><tr><td><![endif]-->
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:600px;background-color:#fffdf7;border:1px solid #dce1d7;border-radius:12px;">
<tr><td bgcolor="#153f48" style="padding:28px 28px 24px;background-color:#153f48;border-radius:12px 12px 0 0;">
  <p style="margin:0;color:#fffdf7;font-size:22px;line-height:28px;font-weight:bold;">The Next Season</p>
  <p style="margin:5px 0 0;color:#dfbd72;font-size:11px;line-height:16px;font-weight:bold;letter-spacing:3px;">FISHING</p>
</td></tr>
<tr><td style="padding:30px 28px 26px;">
  <p style="margin:0 0 12px;color:#176b70;font-size:11px;line-height:18px;letter-spacing:2px;font-weight:bold;">A PLACE IN YOUR CREW</p>
  <h1 style="margin:0 0 16px;color:#153f48;font-size:30px;line-height:36px;font-weight:bold;">You’re invited to the crew.</h1>
  <p style="margin:0 0 22px;color:#506966;font-size:16px;line-height:25px;">The next catch. The favorite cove. The days you’ll talk about later. Keep them together with your crew on The Next Season Fishing.</p>
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#f0f4ed;border:1px solid #dbe4d8;border-radius:8px;">
  <tr><td style="padding:18px 20px;">
    <p style="margin:0 0 5px;color:#506966;font-size:11px;line-height:17px;letter-spacing:1px;font-weight:bold;">YOUR GROUP</p>
    <p style="margin:0 0 10px;color:#153f48;font-size:22px;line-height:29px;font-weight:bold;word-break:break-word;overflow-wrap:anywhere;">${group}</p>
    <p style="margin:0 0 6px;color:#176b70;font-size:13px;line-height:20px;font-weight:bold;">Invited role: ${role}</p>
    <p style="margin:0;color:#506966;font-size:13px;line-height:21px;">${permissions}</p>
  </td></tr></table>
  <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin-top:24px;margin-bottom:20px;">
  <tr><td align="center" bgcolor="#176b70" style="background-color:#176b70;border-radius:6px;mso-padding-alt:15px 26px;">
    <a href="${link}" style="display:inline-block;padding:15px 26px;color:#ffffff;font-size:16px;line-height:22px;font-weight:bold;text-decoration:none;border-radius:6px;">Sign in &amp; join the group</a>
  </td></tr></table>
  <p style="margin:0 0 16px;color:#506966;font-size:13px;line-height:21px;">Your invitation code will be filled in automatically after sign-in. Confirm joining on the next screen.</p>
  <p style="margin:0 0 12px;color:#183f45;font-size:14px;line-height:23px;"><strong>New here?</strong> Create an account or sign in using the email address that received this invitation. Then accept the invitation to join.</p>
  <p style="margin:0 0 18px;color:#506966;font-size:13px;line-height:21px;">Already part of another crew? You can belong to multiple groups. Joining this one won’t remove you from any others.</p>
  <p style="margin:0;color:#506966;font-size:12px;line-height:20px;"><strong>Invitation expires:</strong> ${expiry}</p>
  <hr style="margin:24px 0;border:0;border-top:1px solid #e0e5dc;">
  <p style="margin:0 0 8px;color:#506966;font-size:12px;line-height:20px;">Button not working? Copy and paste this link into your browser:</p>
  <p style="margin:0;word-break:break-all;overflow-wrap:anywhere;"><a href="${link}" style="color:#176b70;font-size:12px;line-height:20px;text-decoration:underline;word-break:break-all;">${link}</a></p>
</td></tr>
<tr><td style="padding:22px 28px;border-top:1px solid #e0e5dc;">
  <p style="margin:0 0 8px;color:#183f45;font-size:13px;line-height:21px;font-weight:bold;">For the ones who always say “one more cast.”</p>
  <p style="margin:0;color:#506966;font-size:11px;line-height:18px;">The Next Season Fishing<br>If you weren’t expecting this invitation, you can safely ignore it.</p>
</td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table>
</body></html>`;
  return { subject, text, html };
}

function encodeSubject(subject: string): string {
  // Each RFC 2047 encoded word must fit within 75 characters; never split a
  // multibyte character when folding long or non-English group names.
  const chunks: string[] = [];
  let chunk = "";
  for (const character of subject) {
    if (Buffer.byteLength(chunk + character, "utf8") > 42) {
      chunks.push(chunk);
      chunk = "";
    }
    chunk += character;
  }
  if (chunk) chunks.push(chunk);
  return chunks.map(value => `=?UTF-8?B?${Buffer.from(value).toString("base64")}?=`).join("\r\n ");
}

function encodePart(content: string): string {
  return Buffer.from(content, "utf8").toString("base64").match(/.{1,76}/g)!.join("\r\n");
}

export function createGroupInvitationMessage(input: InvitationEmail & { to: string }): string {
  if (/[\r\n]/.test(input.to)) throw new Error("Invalid recipient");
  const email = renderGroupInvitationEmail(input);
  const boundary = `tns_invite_${randomBytes(18).toString("hex")}`;
  const message = [
    `To: ${input.to}`,
    `Subject: ${encodeSubject(email.subject)}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    encodePart(email.text),
    `--${boundary}`,
    "Content-Type: text/html; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    encodePart(email.html),
    `--${boundary}--`,
    "",
  ].join("\r\n");
  return Buffer.from(message, "utf8").toString("base64url");
}
