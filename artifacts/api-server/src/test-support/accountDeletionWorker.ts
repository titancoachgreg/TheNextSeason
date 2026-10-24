// Subprocess fixture for restart tests. Providers are always mocked here.
import assert from "node:assert/strict";
import { mock } from "node:test";
import { clerkClient } from "@clerk/express";
import { ReplitConnectors } from "@replit/connectors-sdk";
import { pool } from "@workspace/db";
import { processAccountDeletions } from "../lib/accountDeletion";
import { alertOverdueAccountDeletions } from "../lib/accountDeletionOperations";
import { ObjectStorageService, objectStorageClient } from "../lib/objectStorage";

const [mode, reference, photo] = process.argv.slice(2);
try {
  if (mode === "fail-pass") {
    assert.match(reference, /^user_synthetic_ops_[0-9a-f-]{36}$/);
    mock.method(clerkClient.users, "deleteUser", async (id: string) => {
      assert.equal(id, reference);
      throw new Error("Synthetic restart provider failure");
    });
    mock.method(ObjectStorageService.prototype, "getPrivateObjectDir", () => "/synthetic/private");
    mock.method(objectStorageClient, "bucket", () => ({ getFiles: async () => [[]] }));
    mock.method(ObjectStorageService.prototype, "deleteObjectEntityFile", async (path: string) => {
      assert.equal(path, photo);
      throw new Error("Synthetic storage failure");
    });
    await processAccountDeletions(reference);
  } else if (mode === "check-cooldown") {
    assert.match(reference, /^[0-9a-f-]{36}$/);
    let sends = 0;
    mock.method(ReplitConnectors.prototype, "proxy", async () => {
      sends++;
      throw new Error("Unexpected alert after restart");
    });
    await alertOverdueAccountDeletions(reference);
    assert.equal(sends, 0);
  } else {
    throw new Error("Unknown synthetic worker mode");
  }
} finally {
  mock.restoreAll();
  await pool.end();
}
