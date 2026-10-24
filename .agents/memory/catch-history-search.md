---
name: Catch history search and totals
description: Search semantics for catch history must stay consistent across pages and aggregate totals.
---

Catch-history search belongs in the server query rather than filtering only the rows already loaded in the browser. Search is a case-insensitive substring across species names, angler names, catch notes, and saved-spot names, and must constrain both returned rows and aggregate fish/log totals.

**Why:** Client-only search makes complete API totals disagree with the visible result set and can hide matching catches on later pages.

**How to apply:** When changing catch-history search, keep the API contract, aggregate query, pagination query keys, and UI summary aligned on the same search term.
