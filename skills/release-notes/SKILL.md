---
name: release-notes
description: "Draft a tester-friendly changelog that distinguishes shipped fixes from pending work."
license: Apache-2.0
metadata:
  author: OpenMind
  version: "1.0.0"
---

# Release notes

Use the supplied change list, build identifier and test results. A planned feature does not belong under shipped.

1. Start with the build and who it is for.
2. Group user-visible changes under Added, Fixed and Known issues. Omit empty groups.
3. For each fix, describe what the user saw before and what they should see now.
4. Report which platforms actually passed. Keep an untested platform distinct from a passing one.
5. List installation or migration steps only when the maintainer supplied them.

Return the notes as a draft. Do not publish, tag a release or claim a signature without supporting evidence.
