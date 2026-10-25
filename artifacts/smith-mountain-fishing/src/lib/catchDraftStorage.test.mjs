import assert from "node:assert/strict";
import test from "node:test";
import {
  catchDraftStorageKey,
  hasUnassignedLegacyCatchDraft,
  legacyCatchDraftKey,
  quarantineLegacyCatchDraft,
  unassignedLegacyCatchDraftKey,
} from "./catchDraftStorage.ts";

function createStorage(entries = {}) {
  const values = new Map(Object.entries(entries));
  return {
    getItem: key => values.has(key) ? values.get(key) : null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key),
  };
}

test("draft keys are distinct for each crew", () => {
  assert.notEqual(catchDraftStorageKey("crew-a"), catchDraftStorageKey("crew-b"));
  assert.equal(catchDraftStorageKey("crew/a"), "sml-catch-draft:crew%2Fa");
});

test("an old crew-unassigned draft is preserved outside crew draft keys", () => {
  const draft = JSON.stringify({ notes: "Old unfinished catch" });
  const storage = createStorage({ [legacyCatchDraftKey]: draft });

  assert.equal(quarantineLegacyCatchDraft(storage), true);
  assert.equal(storage.getItem(legacyCatchDraftKey), null);
  assert.equal(storage.getItem(unassignedLegacyCatchDraftKey), draft);
  assert.equal(storage.getItem(catchDraftStorageKey("crew-a")), null);
  assert.equal(hasUnassignedLegacyCatchDraft(storage), true);
});

test("quarantine does not overwrite an existing legacy draft", () => {
  const oldDraft = JSON.stringify({ notes: "Older draft" });
  const newDraft = JSON.stringify({ notes: "Newer draft" });
  const storage = createStorage({
    [legacyCatchDraftKey]: newDraft,
    [unassignedLegacyCatchDraftKey]: oldDraft,
  });

  assert.equal(quarantineLegacyCatchDraft(storage), false);
  assert.equal(storage.getItem(legacyCatchDraftKey), newDraft);
  assert.equal(storage.getItem(unassignedLegacyCatchDraftKey), oldDraft);
  assert.equal(hasUnassignedLegacyCatchDraft(storage), true);
});

test("quarantining an absent legacy draft is a no-op", () => {
  const storage = createStorage();
  assert.equal(quarantineLegacyCatchDraft(storage), false);
  assert.equal(hasUnassignedLegacyCatchDraft(storage), false);
});
