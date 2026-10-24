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

Saved-spot fish summaries use one adjustable, browser-saved radius across all spots; the default is 50 meters, and catch records remain independently logged.

**Why:** Catch records store coordinates independently, while the user wants to choose how close a catch must be to count for every saved spot.

**How to apply:** Use the same user-selected meter radius in saved-spot lists and map popups, without changing catch pins or claiming a permanent spot-to-catch relationship.
