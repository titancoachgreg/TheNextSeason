---
name: Photo cleanup safety
description: Why photo cleanup must outlive deletion and tolerate late signed uploads and cross-group references.
---

Deleting bytes before an issued signed PUT URL expires can remove an upload that is still in flight; deleting only once after expiry can also miss late bytes if cleanup does not retry. Track each issued path durably, wait beyond the signed PUT lifetime before removing it, and keep a final deleted-group prefix scan.

**Why:** Upload authorization is issued before the upload completes and cannot be revoked by deleting the catch or group database rows.

**How to apply:** When changing upload expiry or cleanup scheduling, keep the settlement window longer than the signed URL lifetime and do not delete tracked unattached uploads during that window. Clear the expiry job transactionally when the path is attached. Photo attachment must serialize with cleanup and check object existence, so stale paths cannot silently become broken catch photos.

The final group-prefix pass must start after the signed-upload settlement deadline; a paginated scan that started earlier does not qualify just because it finishes later.

**Why:** A long scan can cross the expiry boundary while still missing uploads that complete before signed URLs expire.

**How to apply:** Persist the scan start time with its cursor and begin a new full pass after the settlement deadline if the current pass began earlier.

For ordinary catch/group cleanup, preserve any surviving catch reference, even if historical data puts that reference in another group. Account deletion has a separate, user-requested policy for deleting the account owner's bytes.

**Why:** Group cleanup must not damage surviving catches or another group's uploaded photos; account deletion intentionally removes personal data.

**How to apply:** Do not reuse the account-deletion policy of detaching other catch references in group/catch cleanup.
