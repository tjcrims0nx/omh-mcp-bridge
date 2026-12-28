# OpenMind developer Plugins

Open [Plugins](index.html) locally from the [Connections hub](../index.html). Search, filters and provider initials work offline. Local preview guides open other Bridge files; **Reference** opens the linked service’s official source page. A reference never offers a fake Connect button.

## What is actually available?

- **3 local operator previews:** GitHub (one eligible repo’s issue/PR titles), Google Drive (one chosen Google Doc) and Notion (one selected shared page). The catalog never reads the live session, claims an account is connected, or performs authentication. See the per-service guide for permissions and disconnect.
- **12 references with no OpenMind connector:** CircleCI, Vercel, Linear, Atlassian, Figma, Snowflake, Slack, Teams, Gmail, Outlook Email, Google Calendar and Outlook Calendar.
- **Separate surfaces:** OpenAI project-model preview instructions, ChatGPT setup options and the Skills directory are linked but not included in the plugin count. No credentials, accounts, consent or permissions transfer between them.

## Curation

From the previous 38 public listings, **14 were retained, 24 removed, and one new developer documentation entry (CircleCI) added**. The result is 15 entries across Code & CI, Planning & design, Docs & data, and Team workflow. This is a deliberately maintained developer selection, not a mirror of ChatGPT’s marketplace.

The retained listings link to their previously reviewed sources; CircleCI links directly to its [official API documentation](https://circleci.com/docs/api/v2/). Group names and one-line descriptions describe engineering workflows. They are not grants or promises that every feature of those services is implemented.

## Verify

Run `node connectors/public-app-directory/build.mjs --check` and `node --test test/public-app-directory.test.mjs test/connection-inventory-integration.test.mjs`. For the actual file entry, run `python3 test/public-app-directory-browser.py` with Playwright and Chromium installed. Set `OMH_CATALOG_CAPTURE_DIR` to an existing temporary directory for optional mobile/desktop screenshots.

Changing the roster requires explicit source and test edits. Keep HTTPS references and exact local guide paths pinned. No external client code, logos, SDKs, model-callable tools or credential fields belong in this directory.
