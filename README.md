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
