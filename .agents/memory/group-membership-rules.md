---
name: Group membership and permissions
description: User-confirmed rules for multiple group memberships, roles, invitations, and catch deletion.
---

A user can create a group and also belong to other groups. Group invitations can assign member or admin roles. Only group admins (including the creating owner) can invite new people.

After sign-in, show the groups the user belongs to and let them choose which group’s logbook to open.

Only group owners and admins can delete catches from a group logbook. Members cannot delete catches, including catches they recorded.

**Why:** The user explicitly requested these group-membership, invitation, post-login selection, and catch-deletion rules.

**How to apply:** Keep membership and authorization group-specific. The chooser must use the signed-in user’s memberships, and selecting another group must never grant access to a group the account has not joined. Enforce catch deletion roles on the API as well as in the UI; account-cleanup operations remain separate.
