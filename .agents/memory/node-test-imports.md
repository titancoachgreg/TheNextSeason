---
name: Node test imports
description: Avoid module-resolution failures when Node-native tests import generated TypeScript workspace packages.
---

Node-native `.mjs` tests may fail to import workspace TypeScript packages whose generated modules use extensionless imports, even when those packages work through the app's bundler and type checker. Keep code under test independent of those imports or test its runtime behavior through a compatible runner.

**Why:** The project's Node test runner could not resolve an extensionless generated API-client import used by a cache invalidation utility.

**How to apply:** When a plain Node test needs to verify API query-key invalidation, avoid importing the generated API client in that helper; test the key prefixes emitted by the client instead.
