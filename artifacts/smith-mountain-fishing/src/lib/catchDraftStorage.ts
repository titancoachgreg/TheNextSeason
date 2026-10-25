export const legacyCatchDraftKey = "sml-catch-draft";
export const unassignedLegacyCatchDraftKey = "sml-catch-draft-unassigned";

type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function catchDraftStorageKey(groupId: string): string {
  return `sml-catch-draft:${encodeURIComponent(groupId)}`;
}

export function quarantineLegacyCatchDraft(storage: DraftStorage): boolean {
  try {
    const legacyDraft = storage.getItem(legacyCatchDraftKey);
    if (legacyDraft === null) return false;

    const existingQuarantine = storage.getItem(unassignedLegacyCatchDraftKey);
    if (existingQuarantine !== null && existingQuarantine !== legacyDraft) return false;
    if (existingQuarantine === null) storage.setItem(unassignedLegacyCatchDraftKey, legacyDraft);
    storage.removeItem(legacyCatchDraftKey);
    return true;
  } catch {
    return false;
  }
}

export function hasUnassignedLegacyCatchDraft(storage: DraftStorage): boolean {
  try {
    return storage.getItem(unassignedLegacyCatchDraftKey) !== null
      || storage.getItem(legacyCatchDraftKey) !== null;
  } catch {
    return false;
  }
}
