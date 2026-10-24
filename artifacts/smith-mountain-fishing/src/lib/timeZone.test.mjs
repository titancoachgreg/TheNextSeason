import assert from "node:assert/strict";
import test from "node:test";
import { accountDate, localDateTimeToIso, localDateTimeValue } from "./timeZone.ts";

test("local input values use the saved time zone instead of a UTC slice", () => {
  assert.equal(localDateTimeValue("2026-10-24T02:30:00Z", "America/New_York"), "2026-10-23T22:30");
  assert.equal(accountDate("2026-10-24T02:30:00Z", "America/New_York"), "Oct 23, 2026");
});
test("converts summer, winter, and fractional offsets without depending on the device zone", () => {
  assert.equal(localDateTimeToIso("2026-07-12T09:15", "America/New_York"), "2026-07-12T13:15:00.000Z");
  assert.equal(localDateTimeToIso("2026-01-12T09:15", "America/New_York"), "2026-01-12T14:15:00.000Z");
  assert.equal(localDateTimeToIso("2026-07-12T09:15", "Asia/Kathmandu"), "2026-07-12T03:30:00.000Z");
  assert.equal(localDateTimeToIso("2026-07-12T09:15", "Pacific/Honolulu"), "2026-07-12T19:15:00.000Z");
});
test("rejects a skipped spring-forward time rather than silently moving a catch", () => {
  assert.throws(() => localDateTimeToIso("2026-03-08T02:30", "America/New_York"), /does not exist/);
});
test("new ambiguous times use the first occurrence, but unchanged edits preserve the exact original instant", () => {
  assert.equal(localDateTimeToIso("2026-11-01T01:30", "America/New_York"), "2026-11-01T05:30:00.000Z");
  const original = "2026-11-01T06:30:45.123Z";
  assert.equal(localDateTimeToIso("2026-11-01T01:30", "America/New_York", original), original);
});
test("invalid dates do not roll over into a different calendar day", () => {
  assert.throws(() => localDateTimeToIso("2026-02-30T12:00", "UTC"), /valid date/);
  assert.throws(() => localDateTimeToIso("", "UTC"), /valid date/);
});
