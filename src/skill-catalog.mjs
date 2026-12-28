// Closed first-party documentation catalog. No paths, URLs or programs accepted as input.
const definitions = [
  {
    "slug": "bug-report",
    "title": "Bug report",
    "category": "Engineering",
    "description": "Turn a tester’s observations into a reproducible issue without guessing a cause.",
    "body": "# Bug report\n\nUse only observations the reporter supplied. Do not request passwords, tokens or private logs.\n\n1. Identify the app, build, device and operating system. Mark missing fields as unknown.\n2. List the smallest sequence of actions the reporter actually took.\n3. Put expected and observed outcomes on separate lines. Quote a visible error exactly after removing personal information.\n4. Record how often it happened, what still works and any workaround the reporter verified.\n5. End with one concrete acceptance check that a fixed build should pass.\n\nOutput a short title, environment, steps, expected result, actual result and acceptance check. Keep hypotheses clearly separate from evidence."
  },
  {
    "slug": "release-notes",
    "title": "Release notes",
    "category": "Writing",
    "description": "Draft a tester-friendly changelog that distinguishes shipped fixes from pending work.",
    "body": "# Release notes\n\nUse the supplied change list, build identifier and test results. A planned feature does not belong under shipped.\n\n1. Start with the build and who it is for.\n2. Group user-visible changes under Added, Fixed and Known issues. Omit empty groups.\n3. For each fix, describe what the user saw before and what they should see now.\n4. Report which platforms actually passed. Keep an untested platform distinct from a passing one.\n5. List installation or migration steps only when the maintainer supplied them.\n\nReturn the notes as a draft. Do not publish, tag a release or claim a signature without supporting evidence."
  },
  {
    "slug": "accessibility-review",
    "title": "Accessibility review",
    "category": "Design",
    "description": "Review a supplied UI flow for keyboard access, labels and understandable status updates.",
    "body": "# Accessibility review\n\nDescribe observations separately from checks that still require a device or assistive technology.\n\n1. Name the screen, the task and the intended user action.\n2. Check that each actionable control has a meaningful label and an identifiable focus state.\n3. Follow the focus order from entry to completion. Note controls that are unreachable or cause a trap.\n4. Check whether loading, failure and success are communicated without relying on color alone.\n5. Write one finding per issue: location, observed impact, suggested change and a retest step.\n\nDo not infer keyboard, screen reader or contrast test results from a screenshot alone."
  }
];

export const skills = Object.freeze(definitions.map(definition => Object.freeze({
  ...definition,
  publisher: 'OpenMind', version: '1.0.0', license: 'Apache-2.0',
  uri: 'omh-skill://catalog/' + definition.slug
})));

export function skillMarkdown(skill) {
  return ['---', 'name: ' + skill.slug, 'description: ' + JSON.stringify(skill.description),
    'license: ' + skill.license, 'metadata:', '  author: ' + skill.publisher,
    '  version: ' + JSON.stringify(skill.version), '---', '', skill.body, ''].join('\n');
}

export function registerSkillResources(server) {
  for (const skill of skills) {
    const text = skillMarkdown(skill);
    server.registerResource(skill.slug, skill.uri, {
      title: skill.title, description: skill.description, mimeType: 'text/markdown'
    }, async () => ({ contents: [{ uri: skill.uri, mimeType: 'text/markdown', text }] }));
  }
}
