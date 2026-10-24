---
name: Node test imports
description: Avoid module-resolution failures when Node-native tests import generated TypeScript workspace packages.
---

Plain Node `.mjs` tests may fail to import workspace TypeScript packages whose generated modules use extensionless imports, even when those packages work through the app's bundler and type checker. When tests need to verify a contract owned by generated TypeScript, run Node's built-in test runner through `tsx` and import the real generated client rather than copying its keys.

**Why:** Duplicated API query-key strings can drift from generated code. A TypeScript-aware runner loads the generated client directly while preserving `node:test` tests.

**How to apply:** Use `tsx --test` for Node test files that exercise the generated client. If a test depends on browser-like timers, establish its `window` environment before dynamically importing code that loads React Query.
