---
name: OpenAPI nested response shapes
description: Keep response fields inside the intended array-item schema when changing OpenAPI contracts.
---

When adding a field to a nested OpenAPI response object, preserve the indentation and verify that `required` and `properties` remain under the intended `items` schema. Codegen may accept a misaligned field as an optional sibling at the response root, and generated validation can then silently strip it from each array item.

**Why:** A timeline response initially built successfully while dropping each point's `count`, so only integration tests that inspected parsed response data exposed the contract error.

**How to apply:** After editing nested response schemas, run codegen and an endpoint test that asserts the field's value in the serialized response; do not treat successful codegen alone as proof the schema shape is right.
