import { clerkClient, getAuth } from "@clerk/express";
import { reverificationError } from "@clerk/shared/authorization-errors";
import { Router, type IRouter } from "express";
import { DeleteAccountBody, UpdateMyTimeZoneBody } from "@workspace/api-zod";
import { db, fishingUsersTable } from "@workspace/db";
import { and, eq, isNull, sql } from "drizzle-orm";
import { canonicalTimeZone } from "../lib/timeZone";
import { accountDeletionStarted, accountHasOwnedGroups, OwnedGroupsError, requestAccountDeletion } from "../lib/accountDeletion";
import { requireAuth } from "../middlewares/requireAuth";

const router: IRouter = Router();
router.patch("/me/time-zone", requireAuth, async (req, res): Promise<void> => {
  const parsed = UpdateMyTimeZoneBody.safeParse(req.body);
  const timeZone = parsed.success ? canonicalTimeZone(parsed.data.timeZone) : null;
  if (!timeZone) {
    res.status(400).json({ error: "Choose a valid IANA time zone, such as America/New_York." });
    return;
  }
  const supported = await db.execute(sql`select 1 from pg_timezone_names where name = ${timeZone} limit 1`);
  if (!supported.rows.length) {
    res.status(400).json({ error: "This time zone is not supported. Please choose another." });
    return;
  }
  const updated = await db.update(fishingUsersTable).set({ timeZone, updatedAt: new Date() })
    .where(and(eq(fishingUsersTable.id, getAuth(req).userId!),
      parsed.success && parsed.data.onlyIfUnset ? isNull(fishingUsersTable.timeZone) : undefined)).returning({ id: fishingUsersTable.id });
  if (!updated.length) {
    if (parsed.success && parsed.data.onlyIfUnset) {
      res.status(204).end();
      return;
    }
    res.status(404).json({ error: "Load your account before saving a time zone." });
    return;
  }
  res.status(204).end();
});

router.delete("/me", requireAuth, async (req, res): Promise<void> => {
  const parsed = DeleteAccountBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Type DELETE to confirm permanent account deletion." });
    return;
  }
  const auth = getAuth(req);
  const userId = auth.userId!;
  if (await accountDeletionStarted(userId)) {
    res.status(202).json({ status: "deletion_requested" });
    return;
  }
  if (await accountHasOwnedGroups(userId)) {
    res.status(409).json({ error: new OwnedGroupsError().message });
    return;
  }
  const requirement = { level: "first_factor" as const, afterMinutes: 10 };
  if (!auth.has({ reverification: requirement })) {
    res.status(403).json({
      error: "Confirm your identity to permanently delete your account.",
      code: "REAUTH_REQUIRED",
      ...reverificationError(requirement),
    });
    return;
  }
  const identity = await clerkClient.users.getUser(userId);
  const emails = identity.emailAddresses
    .filter(address => address.verification?.status === "verified")
    .map(address => address.emailAddress.toLowerCase());
  try {
    await requestAccountDeletion(userId, emails);
    res.status(202).json({ status: "deletion_requested" });
  } catch (error) {
    if (error instanceof OwnedGroupsError) {
      res.status(409).json({ error: error.message });
      return;
    }
    throw error;
  }
});
export default router;
