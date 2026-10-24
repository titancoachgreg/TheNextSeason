---
name: Account deletion data policy
description: The user's explicit choice about catches and photos when an account is deleted.
---

Delete their catches and photos too when an account is deleted; do not retain them under a “Deleted angler” identity.

**Why:** The user explicitly selected “Delete their catches and photos too” rather than keeping shared catches and photos.

**How to apply:** Preserve this policy in account-deletion flows and cleanup behavior. Do not introduce anonymized catch retention without asking the user.

Do not introduce a shared “Deleted angler” or service-account owner to satisfy
ownership references after an identity has already been deleted outside the app.

**Why:** External deletion cannot be stopped by the in-app ownership check. A
surrogate principal would leave ownership attached to an inaccessible identity
and blur the distinction between preserving the group and retaining the account.

**How to apply:** Keep group retention separate from profile retention. Recover
ownership using surviving members; an empty group's ownership can be absent
until an operator verifies an authorized claimant.
