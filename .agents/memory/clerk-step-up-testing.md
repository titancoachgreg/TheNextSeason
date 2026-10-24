---
name: Clerk step-up verification in tests
description: Helper-issued sign-in sessions do not necessarily satisfy recent-factor checks.
---

A fresh sign-in through a testing helper is not proof of recent first-factor verification. Ticket-based synthetic sessions can fail Clerk's recent-factor check even immediately after signing out and signing in again.

**Why:** Account-deletion testing remained blocked after helper re-login, but passed after the synthetic user completed Clerk's native email-code reverification. Do not weaken security checks to accommodate helper sessions.

**How to apply:** Sensitive actions should offer explicit reverification rather than repeatedly instructing users to sign in again. The successful test-email/code entry here was app-triggered step-up verification, not initial sign-in.

For initial authentication tests, read `.local/skills/testing/clerk-auth.md` and use the supported programmatic Clerk sign-in with explicit identity-claim overrides. Do not require submission of native Clerk sign-in/sign-up forms.

**Why:** Requiring native initial-auth UI submission blocked an invitation-flow check in this environment; the approved helper can verify the application's post-auth handoff without testing the vendor's authentication UI.
