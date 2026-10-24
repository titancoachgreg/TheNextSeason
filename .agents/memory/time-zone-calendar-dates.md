---
name: Calendar dates and historical catch times
description: Date-only API values must not become instants; legacy catch times cannot safely be repaired in bulk.
---

Treat local calendar dates as date strings, not timestamps.

**Why:** This project's Orval/Zod generation coerces OpenAPI `format: date` response values into JavaScript Dates. Serializing those produces UTC-midnight ISO instants rather than the original calendar keys, which breaks local-day timeline labels and comparisons.

**How to apply:** Calendar bucket keys should use validated `YYYY-MM-DD` strings without date coercion. True catch timestamps remain instants and are formatted or bucketed in the viewer's account time zone.

Do not retroactively shift historical catch timestamps merely because time-zone handling changes.

**Why:** The former catch form prefilled a UTC-sliced datetime while saving it through browser-local parsing. Old records entered from that prefill cannot be distinguished reliably from records whose times users entered manually.

**How to apply:** Keep stored historical instants intact unless a correction is backed by confirmed source information and the user's approval. Correct display and new/edit input behavior rather than guessing a bulk offset.
