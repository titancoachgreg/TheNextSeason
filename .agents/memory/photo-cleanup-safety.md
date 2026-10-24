---
name: Photo cleanup safety
description: Why photo cleanup must outlive deletion and tolerate late signed uploads and cross-group references.
---

Deleting bytes once is not sufficient while an issued signed PUT URL is still valid: the client can recreate those bytes after deletion. Keep cleanup work durable until uploads have had time to settle, including a final deleted-group prefix scan.

**Why:** Upload authorization is issued before the upload completes and cannot be revoked by deleting the catch or group database rows.

**How to apply:** When changing upload expiry or cleanup scheduling, keep the settlement window longer than the signed URL lifetime. Photo attachment must serialize with cleanup and check object existence, so stale paths cannot silently become broken catch photos.

For ordinary catch/group cleanup, preserve any surviving catch reference, even if historical data puts that reference in another group. Account deletion has a separate, user-requested policy for deleting the account owner's bytes.

**Why:** Group cleanup must not damage surviving catches or another group's uploaded photos; account deletion intentionally removes personal data.

**How to apply:** Do not reuse the account-deletion policy of detaching other catch references in group/catch cleanup.
