import { getAuth } from "@clerk/express";
import type { Request, Response, NextFunction } from "express";
import { accountDeletionStarted } from "../lib/accountDeletion";

export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const userId = getAuth(req).userId;
  if (!userId) {
    res.status(401).json({ error: "Authentication required" });
    return;
  }
  if (!(req.method === "DELETE" && req.path === "/me") && await accountDeletionStarted(userId)) {
    res.status(410).json({ error: "Account deletion is underway. Sign out to finish.", code: "ACCOUNT_DELETING" });
    return;
  }
  next();
}
