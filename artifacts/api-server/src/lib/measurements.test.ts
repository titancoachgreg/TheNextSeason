import assert from "node:assert/strict";
import test from "node:test";
import {
  inchesToMillimeters,
  gramsToPounds,
  millimetersToInches,
  poundsToGrams,
  validCoordinatePair,
} from "./measurements";
import { canRemoveGroupMember } from "./memberPermissions";

test("converts pounds to stored grams without inventing missing measurements", () => {
  assert.equal(poundsToGrams(4.5), 2041);
  assert.equal(poundsToGrams(null), null);
  assert.equal(poundsToGrams(undefined), null);
  assert.equal(gramsToPounds(poundsToGrams(4.5)), 4.5);
  assert.equal(gramsToPounds(poundsToGrams(1.2)), 1.2);
  assert.equal(gramsToPounds(null), null);
});

test("converts inches to stored millimeters", () => {
  assert.equal(inchesToMillimeters(18.25), 464);
  assert.equal(inchesToMillimeters(0), 0);
  assert.equal(inchesToMillimeters(null), null);
  assert.equal(millimetersToInches(inchesToMillimeters(18.2)), 18.2);
  assert.equal(millimetersToInches(null), null);
});

test("accepts locations only when both coordinates are present or both absent", () => {
  assert.equal(validCoordinatePair(null, null), true);
  assert.equal(validCoordinatePair(undefined, undefined), true);
  assert.equal(validCoordinatePair(37.1, -79.6), true);
  assert.equal(validCoordinatePair(37.1, null), false);
  assert.equal(validCoordinatePair(undefined, -79.6), false);
});

test("limits member removal to owners and admins with safe role boundaries", () => {
  assert.equal(canRemoveGroupMember("owner", "member", false), true);
  assert.equal(canRemoveGroupMember("owner", "admin", false), true);
  assert.equal(canRemoveGroupMember("owner", "owner", false), false);
  assert.equal(canRemoveGroupMember("owner", "member", true), false);
  assert.equal(canRemoveGroupMember("admin", "member", false), true);
  assert.equal(canRemoveGroupMember("admin", "admin", false), false);
  assert.equal(canRemoveGroupMember("member", "member", false), false);
});
