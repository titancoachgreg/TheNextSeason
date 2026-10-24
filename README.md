# The Next Season Fishing

A private, shared fishing logbook for families and friend groups. Smith Mountain Lake, Virginia is the first supported lake; the product is intended to expand to more lakes. The first version supports group access, an interactive lake map, catch logging, searchable history, catch photos, and group catch summaries.

## Start here

1. Open the app and create an account.
2. Create a fishing group, or join one with its invite code.
3. Use the map to choose a fishing location, or open **Log catch** and add location later.
4. Add a species, angler, catch time, optional measurements and photo, then save.
5. Open **History** to find or edit a catch. The group summary uses recorded measurements only.

The database starts without sample catch records. The default freshwater species catalog is inserted idempotently the first time the authenticated species list is requested.

## Project commands

```bash
pnpm --filter @workspace/smith-mountain-fishing run typecheck
pnpm --filter @workspace/api-server run typecheck
pnpm --filter @workspace/api-server run test
pnpm --filter @workspace/api-spec run codegen
pnpm --filter @workspace/db run push
```

The app and API run in their managed Replit workflows. Schema push applies changes to the development database. The API contract is owned by `lib/api-spec/openapi.yaml`; regenerate the typed client and validation schemas after every contract change.

## Services and environment

- Web app: React, TypeScript, Vite, Tailwind CSS, and Wouter.
- API: shared Express server with Clerk session authentication.
- Data: Replit PostgreSQL with Drizzle ORM.
- Map: Leaflet with OpenStreetMap tiles.
- Catch photos: private Replit App Storage objects, served only to authenticated members of the group attached to the catch.

Replit provisions the database, Clerk development and production credentials, and App Storage variables. The relevant names are `DATABASE_URL`, `CLERK_SECRET_KEY`, `CLERK_PUBLISHABLE_KEY`, `VITE_CLERK_PUBLISHABLE_KEY`, `PRIVATE_OBJECT_DIR`, `PUBLIC_OBJECT_SEARCH_PATHS`, and `DEFAULT_OBJECT_STORAGE_BUCKET_ID`. Do not copy secret values into source files or this document.

### Accounts deleted through Clerk administration

`POST /api/webhooks/clerk` accepts Clerk `user.deleted` events. It authenticates
the **unaltered raw JSON body** with Clerk's webhook verifier and the Svix ID,
timestamp, and signature headers; it does not require a browser session. Missing
configuration returns 503; invalid signatures, stale/future timestamps, and
malformed deletion data return 400. Unrelated signed event types return 204.

**Required activation:** A provider administrator must register this endpoint on
the app's reachable origin, subscribe to `user.deleted`, and save that endpoint's
signing secret as `CLERK_WEBHOOK_SIGNING_SECRET` using the workspace Secrets flow.
Use separate endpoint secrets for Development and Production, paired with the
corresponding Clerk instance; never share a development signing secret with the
published app. The Clerk API secret is **not** a webhook signing secret. Restart
the API after configuration, then use the provider's synthetic delivery/replay
facility to confirm a 204. No endpoint registration or signing secret is created
automatically by this code. Do not delete a real account just to test delivery.

The handler commits personal-record removal and the existing durable
account-deletion job before returning 204. Database failure returns 500 so the
provider can retry. Storage cleanup is asynchronous and retryable; the same worker
removes saved and abandoned uploads and waits beyond the signed-upload lifetime
to catch late uploads. Verified external events mark the identity as already
deleted, so the worker never needs to delete it through Clerk again. Simultaneous
deliveries, retries, and callbacks from in-app account deletion reuse the job.
Completed jobs retain their existing short-lived tombstones; a much later replay
may queue a harmless new upload scan but cannot repeat an ownership transfer.

**Ownership recovery:** An external deletion never deletes owned groups. Within
the cleanup transaction, the longest-serving remaining admin becomes owner; if
there is no admin, the longest-serving remaining member becomes owner (membership
ID breaks timestamp ties). This is restricted to existing group members, never
an invite recipient or a new signup. The new owner has the existing ownership
controls in Settings and can transfer ownership normally. The removed account's
catches and photos are deleted, not retained under a “Deleted angler” identity;
other anglers' catches survive, with personal trip/photo references detached
where necessary.

An empty group is retained with a null owner and no usable invitations. Code
joins and both email acceptance paths cannot reopen it. It remains inaccessible
until a trusted application/database operator verifies an authorized claimant
out of band. Recovery is an explicit operator action: in a transaction, lock the
group row, verify it still has a null owner and no members, create an owner
membership for the verified existing application account, set the group's owner
to that account, and rotate its invite code. Never assign ownership solely
because someone knows the old invite code. This is intentionally not a public
claim endpoint and does not retain the deleted user's profile.

Run `pnpm --filter @workspace/api-server exec tsx --test src/lib/clerkWebhooks.test.ts`
for synthetic signed-delivery, replay, ownership, and worker-retry checks.
Provider calls and photo storage are mocked; only randomly identified fixture
rows are created and removed from the development database.

## API surface

All user data operations are authenticated and scoped on the server to the signed-in user's fishing group.

- `GET /api/me`, `POST /api/groups`, `POST /api/groups/join`, `GET /api/groups/current`
- `POST /api/groups/current/invite`, `DELETE /api/groups/current/members/{memberId}`
- `GET /api/species`
- `GET/POST /api/catches`, `GET/PATCH/DELETE /api/catches/{catchId}`
- `GET /api/stats/summary`
- `POST /api/storage/uploads/request-url` and group-protected catch-photo reads

Catch weights are stored as grams and lengths/girths as millimeters; the API accepts and displays pounds and inches. Latitude and longitude are stored together or both left blank.

## Current scope

Smith Mountain Lake is the current default; there is not yet a lake selector or lake-specific data model. The first version gives each account one fishing-group membership and stores one primary photo per catch. Fishing trips have a database model but no trip-management screens yet; multi-group switching, offline synchronization, GPS positioning, and advanced analytics remain follow-up work. No catch records or measurements are fabricated.
