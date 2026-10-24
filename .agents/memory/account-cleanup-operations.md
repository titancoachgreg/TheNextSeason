---
name: Account cleanup operations
description: Operator authorization and alert-destination choices for deleted-account cleanup.
---

Account cleanup maintenance belongs to trusted infrastructure operators, not fishing group owners or admins. Use server/database-authorized maintenance rather than exposing internal jobs in the member app.

**Why:** Group ownership is not authority over another account's identity deletion, and operational diagnostics must not reveal deleted-account identifiers or photo paths to ordinary users.

**How to apply:** Keep retries limited to existing unfinished jobs, preserve deletion tombstones and upload-expiry safeguards, and never recreate a profile as a repair strategy.

Cleanup alerts go to the existing connected Gmail mailbox itself, not the deleted account or a group member. Only a random maintenance reference, safe failure stages, counts, and timestamps belong in alerts.

**Why:** The existing Gmail connection is operator-owned and already supports sending; self-addressed alerts need no invented recipient or additional mail-domain setup.

**How to apply:** Verify that the connected mailbox is monitored in the affected environment. Do not infer an operations recipient from fishing-user email records.
