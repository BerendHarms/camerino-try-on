---
description: Add a photo of yourself to Camerino so you can try clothes on
argument-hint: "<path to a full-body photo of you>"
---

Add a photo of the user to Camerino.

Photo: $ARGUMENTS

1. If no path was given, ask for one. The best photo is full-body, standing, facing the camera, in their own room, in good light, wearing fitted clothes.
2. Ask the user to confirm two things: the photo shows them (not someone else), and they are 18 or older. Do not continue without both.
3. Call the Camerino `add_photo_from_file` tool with the path, `is_me: true`, `is_adult: true` and a short label.
4. Confirm it was added and mention they can now right-click clothes in Chrome ("Try this on me") or run `/camerino:try-on`.
