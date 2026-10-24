import { ReplitConnectors } from "@replit/connectors-sdk";
import type { deletionDiagnostic } from "./accountDeletionOperations";

const connectors = new ReplitConnectors();
type Diagnostic = ReturnType<typeof deletionDiagnostic>;

export function renderAccountDeletionAlert(job: Diagnostic) {
  return [
    "The Next Season Fishing: account cleanup is overdue.",
    `Environment: ${process.env.NODE_ENV === "production" ? "production" : "development"}`,
    `Operator reference: ${job.reference}`,
    `Consecutive failed cleanup passes: ${job.consecutiveFailures}`,
    `First failure: ${job.firstFailureAt?.toISOString()}`,
    `Failing stages: ${job.failureKinds.join(", ")}`,
    `Queued photo removals: ${job.remainingPhotoCount}`,
    `Identity deletion pending: ${job.identityDeletionPending ? "yes" : "no"}`,
    "",
    "This is repeated failed work, not the normal 16-minute signed-upload wait.",
    "An authorized operator should check Clerk deletion permissions and App Storage availability.",
    "From a trusted server shell using the affected environment's database:",
    "pnpm --filter @workspace/api-server run account-deletions -- list",
    `pnpm --filter @workspace/api-server run account-deletions -- retry ${job.reference} --confirm`,
    "Retry queues existing cleanup only; it cannot restore a profile. Then list again to verify recovery.",
    "Runbook: docs/account-deletion-operations.md",
    "Do not paste database rows or private photo paths into support tickets.",
  ].join("\n");
}

export async function sendAccountDeletionAlert(job: Diagnostic) {
  // Reuse the existing operator-owned Gmail connection. Never look up a
  // deleted account's email or choose a group member as the recipient.
  const delivery = async () => {
    const profile = await connectors.proxy("google-mail", "/gmail/v1/users/me/profile");
    if (!profile.ok) throw new Error("Operator mailbox unavailable");
    const { emailAddress } = await profile.json() as { emailAddress?: string };
    if (!emailAddress || !/^[^\s<>@\r\n]+@[^\s<>@\r\n]+$/.test(emailAddress)) throw new Error("Invalid operator mailbox");
    const raw = Buffer.from([
      `To: ${emailAddress}`,
      "Subject: [Action required] The Next Season Fishing account cleanup overdue",
      "MIME-Version: 1.0",
      "Content-Type: text/plain; charset=UTF-8",
      "Content-Transfer-Encoding: base64",
      "",
      Buffer.from(renderAccountDeletionAlert(job)).toString("base64"),
    ].join("\r\n")).toString("base64url");
    const response = await connectors.proxy("google-mail", "/gmail/v1/users/me/messages/send", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ raw }),
    });
    if (!response.ok) throw new Error("Operator alert delivery failed");
  };
  // A slow email provider must not prevent the deletion worker from retrying.
  // A timeout is ambiguous: delivery is at-least-once, never falsely acknowledged.
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      delivery(),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("Alert delivery timed out")), 15_000); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
