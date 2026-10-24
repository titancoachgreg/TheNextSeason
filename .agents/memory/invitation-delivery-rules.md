---
name: Invitation delivery and invalidation rules
description: Deliberate resend, throttling, and failure-handling decisions for group invitations.
---

Treat resending as a deliberate replacement, not a duplicate message: require confirmation, issue a fresh seven-day link, and invalidate the preceding link only after the email provider accepts the send. Revoked invitations cannot be resent; an admin must explicitly create a new invitation.

**Why:** An admin needs a clear distinction between renewing a pending invitation and undoing a revocation. A provider failure must not silently destroy the recipient's still-valid link.

**How to apply:** Preserve these guarantees when changing providers, adding queues, or adjusting the invitation UI.

Count failed delivery attempts as well as successful sends toward the email budget. Enforce throttling across processes and across creation/resending, rather than only disabling a browser button.

**Why:** Provider failures and repeated retries can otherwise bypass limits or trigger email floods. Keeping attempt history separate from an invitation's current status prevents revocation or renewal from resetting the budget.

**How to apply:** Keep the current one-minute per-group/recipient cooldown and 30-attempt hourly group limit unless the product requirements change.
