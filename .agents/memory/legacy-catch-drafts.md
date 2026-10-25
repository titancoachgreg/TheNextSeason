---
name: Legacy catch drafts
description: Safe handling of browser-wide catch drafts that predate crew-specific storage.
---

An old catch draft without a stored crew ID cannot be safely assigned to whichever crew is active after an app update. Preserve it separately and require an explicit user choice before restoring it into a crew.

**Why:** The angler may have switched crews after creating the draft, so automatic migration could save it to the wrong shared fishing log.

**How to apply:** When changing draft persistence, do not treat the current active crew as proof of a legacy draft's origin.
