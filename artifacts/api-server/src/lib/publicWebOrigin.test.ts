import assert from "node:assert/strict";
import test from "node:test";
import { getPublicWebOrigin, PRODUCTION_WEB_ORIGIN } from "./publicWebOrigin";

test("production invitation URLs use the configured canonical origin, never preview domains", () => {
  assert.equal(getPublicWebOrigin({ NODE_ENV: "production", REPLIT_DEV_DOMAIN: "preview.replit.dev" }), PRODUCTION_WEB_ORIGIN);
  assert.equal(getPublicWebOrigin({ NODE_ENV: "production", PUBLIC_WEB_ORIGIN: "https://fishing.example/" }), "https://fishing.example");
});

test("development invitations use the platform-owned preview origin or explicit operator configuration", () => {
  assert.equal(getPublicWebOrigin({ NODE_ENV: "development", REPLIT_DEV_DOMAIN: "preview.replit.dev" }), "https://preview.replit.dev");
  assert.throws(() => getPublicWebOrigin({ NODE_ENV: "development" }));
  for (const invalid of ["http://fishing.example", "https://user@fishing.example", "https://fishing.example/path", "https://fishing.example?redirect=evil"]) {
    assert.throws(() => getPublicWebOrigin({ PUBLIC_WEB_ORIGIN: invalid }));
  }
});
