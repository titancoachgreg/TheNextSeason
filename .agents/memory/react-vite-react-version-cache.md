---
name: React version changes in Vite
description: A pnpm Vite artifact can keep using an optimized React DOM bundle from before a package version change.
---

Keep `react` and `react-dom` on the exact same version. When either version changes in the workspace catalog, reinstall dependencies, clear the affected artifact's `node_modules/.vite` dependency cache, then restart its web workflow.

**Why:** The package links and lockfile can already resolve matching versions while Vite still serves its previous optimized React DOM bundle, causing a runtime version-mismatch error.

**How to apply:** Use this sequence for React version changes in any Vite artifact in this workspace. The `.vite` directory is generated cache and safe to regenerate.
