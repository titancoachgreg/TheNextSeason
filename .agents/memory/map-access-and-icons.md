---
name: Group map access and marker rules
description: User requirements for group-required notices and the distinction between catch and saved-location icons.
---

Users must be part of a group to view the interactive catch map, and the interface should explicitly explain that requirement.

**Why:** The user asked to let users know they must belong to a group to see the map.

**How to apply:** Keep a clear create/join-group explanation on group-less map entry paths rather than relying only on an unexplained redirect.

Saved locations offer a collection of five selectable icons. Catch markers on the map must always be fish.

**Why:** The user requested five logos for locations such as home/common spots, and explicitly said fish logos on the map are always a fish.

**How to apply:** Keep catch-marker rendering separate from configurable saved-location icons on both the full map and compact previews.

The map’s base styling should be Apple Maps-inspired: light, low-contrast cartography with pale blue water, using a no-key tile source so development does not depend on a provider API key. Keep fishing pins and map interactions distinct and readable.

**Why:** The user clarified that Apple Maps, rather than Google Maps, is the visual reference, and reported a CARTO key requirement in development.

**How to apply:** Prefer a keyless basemap with subtle color treatment, and preserve the clear light look and rounded controls/popups; do not replace the fishing-specific markers or interaction behavior.

Saved-spot summaries show catches explicitly linked to that spot separately from other nearby catches within one adjustable, browser-saved radius. Catch History and Catch Stats use explicit saved-spot filters with an “All catches” option; Stats also filters by angler and species, and all selected filters apply to the timeline and summary cards. Manually placed map pins stay unlinked, and catch history shows the linked spot’s current name.

**Why:** The user wants fish logged directly on a saved spot to appear there, revised Catch Stats to use saved-spot filters instead of a per-spot totals section, added species filtering beneath angler, and wants to retain the adjustable nearby-catch radius.

**How to apply:** Use saved-location and species IDs for exact filters across history and stats; keep proximity-only catches in a separate section using the same user-selected meter radius in saved-spot lists and map popups. Do not infer a link for manually placed pins.
