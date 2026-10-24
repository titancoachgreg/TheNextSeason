# The Next Season Fishing

A private, mobile-first fishing logbook for groups sharing catches and fishing locations. The product is named The Next Season Fishing; Smith Mountain Lake is the first/default lake, with more lakes planned.

## Run & Operate

- The managed `artifacts/smith-mountain-fishing: web` workflow serves the React app.
- The managed `artifacts/api-server: API Server` workflow serves the shared Express API.
- `pnpm --filter @workspace/smith-mountain-fishing run typecheck` — check the frontend.
- `pnpm --filter @workspace/api-server run typecheck` — check the API.
- `pnpm --filter @workspace/api-server run test` — run measurement and coordinate validation tests.
- `pnpm --filter @workspace/api-server run test:photo-cleanup` — verify durable photo cleanup with isolated storage fixtures.
- `pnpm --filter @workspace/api-server run test:photo-cleanup:storage` — verify cleanup with tiny real uploads in random test-only namespaces; removes those fixtures afterward.
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API types after editing `lib/api-spec/openapi.yaml`.
- `pnpm --filter @workspace/db run push` — apply schema changes to the development database.
- `pnpm --filter @workspace/api-server run account-deletions -- list` — infrastructure-only cleanup diagnostics; see `docs/account-deletion-operations.md` for confirmed retries and Gmail alerts.
- Replit provisions `DATABASE_URL`, Clerk credentials, and App Storage configuration; keep their values in managed secrets.

## Stack

- pnpm workspace, React + TypeScript + Vite + Tailwind
- Shared Express 5 API server
- PostgreSQL + Drizzle ORM
- Clerk authentication with same-origin session cookies
- Leaflet and OpenStreetMap
- Private Replit App Storage for catch photos

## Where things live

- `artifacts/smith-mountain-fishing` — responsive map, catch log, history, detail, stats, group setup, and settings UI
- `artifacts/api-server/src/routes` — authenticated group, catch, statistics, and photo operations
- `lib/api-spec/openapi.yaml` — API contract source of truth
- `lib/db/src/schema` — normalized tables and indexes
- `README.md` — setup, commands, and current MVP limits

## Architecture decisions

- Server requests derive identity from Clerk and scope group records on the server; the browser cannot select another group's data by changing a request parameter.
- Measurements are persisted in grams and millimeters and converted at the API boundary.
- A photo path is only served when a catch in the viewer's group references it; uploaded image bytes are not stored in PostgreSQL.
- Catch deletion, photo replacement/removal, and group deletion queue photo cleanup atomically with their database changes. The API worker retries storage failures with backoff, preserves all surviving catch references, and rescans deleted-group uploads after signed upload URLs expire.
- The initial account model supports one group membership per user to keep the MVP's group selection unambiguous.

## Product

Members can create or join a group, place catch locations on the lake map, record species and measurements, attach a photo, and browse shared catch history and statistics. The group dataset is private by default. Smith Mountain Lake is currently the only supported lake.

## Gotchas

- Invitation email URLs never use request headers. The server uses `PUBLIC_WEB_ORIGIN` if configured; otherwise production uses the verified canonical `https://the-next-season.replit.app`, and development uses the platform-managed preview domain. Update the canonical configuration if the published domain changes.

- The public `/` route is available without login. Catch and group endpoints require an active Clerk session.
- `GET /api/groups/current` and group catch/stat routes return 404 until the user creates or joins a group.
- Group invite codes are case-insensitive. Rotating a code invalidates the previous one.
- Catch coordinates must both be present or both be null.
- A user's development Clerk account is separate from the production account store.

## Pointers

- See `.local/skills/pnpm-workspace/SKILL.md` for workspace and package conventions.
- See `README.md` for the project commands and MVP scope.
