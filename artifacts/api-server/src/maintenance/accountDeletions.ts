import { pool } from "@workspace/db";
import { listDeletionDiagnostics, retryAccountDeletion } from "../lib/accountDeletionOperations";
import { logger } from "../lib/logger";

// This command's authorization boundary is trusted infrastructure access to
// DATABASE_URL. There is deliberately no HTTP endpoint or group-admin shortcut.
const args = process.argv.slice(2).filter(arg => arg !== "--");
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
try {
  if (args[0] === "list" && args.length <= 2 && (!args[1] || uuid.test(args[1]))) {
    logger.info(await listDeletionDiagnostics(args[1]), "Account cleanup diagnostics (operator only)");
  } else if (args[0] === "retry" && args.length === 3 && uuid.test(args[1]) && args[2] === "--confirm") {
    const queued = await retryAccountDeletion(args[1]);
    logger.info({ reference: args[1], queued }, queued ? "Cleanup retry queued" : "No pending cleanup with that reference");
    if (!queued) process.exitCode = 1;
  } else {
    logger.error("Usage: account-deletions -- list [cursor] | retry <reference> --confirm");
    process.exitCode = 1;
  }
} catch {
  logger.error("Maintenance failed. Check database access and schema; no account data was restored.");
  process.exitCode = 1;
} finally {
  await pool.end();
}
