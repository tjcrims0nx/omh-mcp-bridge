---
name: accessibility-review
description: "Review a supplied UI flow for keyboard access, labels and understandable status updates."
license: Apache-2.0
metadata:
  author: OpenMind
  version: "1.0.0"
---

# Accessibility review

Describe observations separately from checks that still require a device or assistive technology.

1. Name the screen, the task and the intended user action.
2. Check that each actionable control has a meaningful label and an identifiable focus state.
3. Follow the focus order from entry to completion. Note controls that are unreachable or cause a trap.
4. Check whether loading, failure and success are communicated without relying on color alone.
5. Write one finding per issue: location, observed impact, suggested change and a retest step.

Do not infer keyboard, screen reader or contrast test results from a screenshot alone.
