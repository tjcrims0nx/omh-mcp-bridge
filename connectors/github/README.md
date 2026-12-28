# GitHub · selected-repository summaries

This first-party Node module supplies a **session-only, read-only account adapter**. It is not an installable GitHub App by itself, and registering it does not add an MCP tool or grant a model any permissions.

## Operator setup

Register your own **GitHub App**, not an OAuth App. Enable device flow and expiring user tokens. Set only repository permissions **Metadata: read**, **Issues: read**, **Pull requests: read**; leave other permissions unset, including contents, Actions, checks, and administration. Install it on **Only select repositories** under the signing-in user's own personal GitHub account. This version refuses organization installations, broader permissions, unbounded user tokens, more than 100 repositories, and an all-repositories installation. The host needs only the app's public numeric App ID and public client ID. No client secret, private key, personal access token, or device-code intermediary is needed.

On **Connect**, call `createGitHubConnector({clientId, appId}).begin()`. Show the returned one-time user code **only in the operator's own UI** and link to the literal `https://github.com/login/device`. Tell the operator to check the app and account shown at GitHub. Never put either code into logs, chat or an MCP result. Poll `poll()` after its reported interval. Do not open a repo or issue until the user picks a returned repository via `selectRepository(id)` and explicitly asks for a summary.

## Results and data boundaries

`summary()` returns the repository name and at most ten recently updated open issue titles/numbers and ten open pull request titles/numbers, from one selected repository. Titles are untrusted external text: render as text, never as markup or instructions, and do not automatically forward the result to a model. A fixed, read-only GitHub GraphQL query requests only these fields and identity checks. Requests go only to GitHub's official device endpoints and API. API calls recheck personal account ownership, installation ID, selected-repositories policy, precise permissions, and the selected repository's immutable IDs. Other installed repositories' basic names and IDs are used **only for selection**; no file contents, diffs, issue bodies or secret values are requested. Responses are byte-limited; redirects and unknown URLs are not followed. Expired access must be granted again; refresh tokens are not saved or used. No writes or automatic sync.

`disconnect()` aborts pending requests and forgets in-memory token references and selection. This does **not** revoke the GitHub-side authorization. To revoke there too, use GitHub Settings → Applications → Authorized GitHub Apps; installation selection is under Installed GitHub Apps. Signing in to OMH is distinct from signing in to ChatGPT: no ChatGPT session or credential is reused. Host UI, reconnect behavior and live consent must be tested with the user's own registered App before this is called shipped.

## References

- [Official GitHub App device authorization](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app)
- [GitHub App installation and selected-repository REST endpoints](https://docs.github.com/en/rest/apps/installations)
- [GitHub App permissions](https://docs.github.com/en/rest/authentication/permissions-required-for-github-apps)
- [GitHub GraphQL Repository reference](https://docs.github.com/en/graphql/reference/objects#repository)

Offline test: `node --test connectors/github/github.test.mjs`. All accounts, tokens and responses in tests are synthetic.
