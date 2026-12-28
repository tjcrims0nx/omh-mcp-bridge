# Public ChatGPT plugin references

Open [the directory](index.html) directly in a browser. Search and filters work offline. The “OpenAI listing” links deliberately leave OpenMind; opening the catalog or filtering never contacts a provider.

The 2026-12-28 snapshot contains **38 distinct listings: 3 local operator previews and 35 references only**. Outlook Email and Outlook Calendar are separate apps. Search “Photoshop” for **Adobe**, “Rovo” for **Atlassian** and “LeadConnector” for **HighLevel**; these aliases do not count as separate apps. Gateways and their downstream catalogs are not counted.

The snapshot uses each listing’s **Developer** as its publisher, not necessarily the vendor whose service it integrates. Categories likewise come from the individual listing pages linked in [catalog.json](catalog.json). A listing whose only developer label is “App developer” is displayed as “Not named in listing”; no vendor is inferred. Links point to the individual OpenAI business page or an explicitly reviewed ChatGPT listing. The date is the public-source check date, not a release date. This is a bounded, manually curated sample, not a live mirror, an OpenAI endorsement or an MCP registry. Open the [official directory](https://chatgpt.com/plugins) for broader coverage.

Only Google Drive, GitHub and Notion have the existing local operator previews mapped here. Their guides describe limited OpenMind-specific behavior; public listings do not import connections, entitlements, skill packages or tools. This feature never asks for credentials, guesses a server address, launches an app, or sends selections to the MCP server.

## Maintain and verify

1. Check the public OpenAI listing in a signed-out session or published OpenAI documentation. Record the exact listing, visible developer, category, short original topic tags, date and independent OpenMind support status. Do not copy logos/descriptions or include unpublished server URLs.
2. Edit `catalog.json`, then run `node connectors/public-app-directory/build.mjs`. Use `--check` to catch a stale HTML snapshot.
3. Run `node --test test/public-app-directory.test.mjs`. If Chromium and Python Playwright are installed, also run `python3 test/public-app-directory-browser.py` for offline behavior.
