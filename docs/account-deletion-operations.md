# Account deletion cleanup: operator runbook

## Access and privacy

These commands are for trusted infrastructure operators with shell access and
database credentials for the affected environment. Group owners/admins and
ordinary signed-in users have **no maintenance API or UI**. Do not share shell
access, database credentials, raw rows, provider errors, or photo paths.

The diagnostic reference is a random UUID, not an account ID. Diagnostics and
alerts contain only that reference, timestamps, stage names, counts, and delivery
state. They do not contain personal emails or private photo URLs.

## What triggers an alert

- A job is unfinished, has at least **3 consecutive failed passes**, and its first
  consecutive failure was at least **30 minutes** ago.
- Failure stages are `identity_provider`, `photo_scan`, `photo_removal`, and
  `invalid_photo_path`. Missing identities/objects (404) are treated as deleted.
- Successful cleanup that is merely waiting for the **16-minute signed-upload
  expiry rescan** is not a failure and never triggers an alert.
- A successful pass clears the failure streak. A later incident starts a new
  streak. Pre-existing jobs begin tracking failures on their next worker pass;
  historical `attempts` are not assumed to represent failures.
- The API worker checks on startup and every 30 seconds. Work and alerts use
  database row locks to avoid simultaneous processing by multiple workers.

## Alert destination and delivery

Alerts use the **existing Gmail connection**, addressed to that connected
mailbox itself (the operator who owns the connection). No deleted-account email
is retrieved. No extra recipient, sender-domain setup, or secret is required.
Verify that the connected mailbox is monitored by the responsible operator in
each environment.

The email names the environment, reference, failing stages, and exact retry
command. It points here for diagnosis. Still-overdue jobs get a reminder after
24 hours. Delivery failures back off from 1 minute to 1 hour, persist in the
database across restarts, and emit `account_deletion_alert_delivery_failed` in
server logs. Reconnect Gmail or restore its read-profile/send permission if
delivery fails. Delivery times out after 15 seconds so a slow mail service does
not indefinitely hold up worker progress.

Delivery is **at least once**: a crash after Gmail accepts a message but before
the database commit, or an ambiguous timeout, can duplicate an alert. Use the
reference to recognize duplicates. A delivery failure never marks cleanup
complete. Operators should monitor the server's `account_deletion_overdue`,
`account_deletion_alert_delivery_failed`, and worker/monitor failure logs too;
email cannot report its own complete outage.

## Inspect and retry

Use a trusted server shell with the intended environment's database. A workspace
shell operates on development; it is not a way to change the published database.
Do not copy production database credentials into a development workspace.

```sh
pnpm --filter @workspace/api-server run account-deletions -- list
# If nextCursor is non-null, get the next page (100 pending jobs per page):
pnpm --filter @workspace/api-server run account-deletions -- list <nextCursor>
```

`queued` has not run yet; `waiting_for_upload_expiry` has no failed work;
`retrying_failure` has failed but is below the alert threshold; `overdue` needs
attention. `alertFailures`, `lastAlertAt`, and `nextAlertAt` show email delivery
health.

1. `identity_provider`: check Clerk service health and the server's deletion
   permission/credential configuration.
2. `photo_scan` or `photo_removal`: check App Storage availability and access.
3. `invalid_photo_path`: use restricted database access to investigate a malformed
   legacy path. Do not blindly discard it or mark the job complete.
4. After fixing the cause, queue one job using its **random reference**:

```sh
pnpm --filter @workspace/api-server run account-deletions -- retry <reference> --confirm
```

This changes only the existing unfinished job's next attempt time. It does not
reset failure history, bypass the signed-upload settlement period, recreate an
identity/profile, or insert a new deletion job. The worker picks it up on a
subsequent tick (normally within 30 seconds; a backlog can take longer). Unknown
or completed references return a nonzero exit status.

List again to verify recovery. Completed jobs disappear from the pending list;
the short-lived completed tombstone remains for 7 days to reject stale sessions.
Never restore deleted profiles as a repair strategy.

## Schema and verification

Apply the additive schema update before starting the new worker:
`pnpm --filter @workspace/db run push`. The post-merge script does this
automatically in development. Apply the same schema through the normal release
process before running the updated server in another environment.

`pnpm --filter @workspace/api-server exec tsx --test src/lib/accountDeletionOperations.test.ts`
uses unique synthetic database jobs and mocked identity, storage, and Gmail
providers. It covers repeated failures, healthy expiry waits, fresh worker
processes, delivery failure/backoff/concurrency, maintenance confirmation, privacy,
and eventual recovery. It sends no real emails and deletes no real identities
or storage objects; fixtures are removed afterward.
