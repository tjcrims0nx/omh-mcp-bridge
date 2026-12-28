# Connected accounts for Bridge operators

Open `connectors/index.html` from this source package. The directory itself works offline and never stores credentials, loads a provider SDK, or connects an account. A live account requires the relevant app registration, provider consent and network connectivity. No shared provider client secrets are bundled.

| Service | Human entry point | Data boundary |
| --- | --- | --- |
| [Drive & Docs](connectors/google-drive.md) | `node src/connectors/google-drive/serve.mjs` and open `http://localhost:43719/` on the same computer | One explicitly chosen Google Doc; credentials stay in the browser. |
| [GitHub](../connectors/github/README.md) | `node scripts/github-operator.mjs` in a local TTY | One eligible repository from the user's personal GitHub App installation, or an explicitly approved and pinned OpenMind-Sec owner installation. Open issue and pull request numbers/titles only. |
| [Notion](connectors/notion-pages.md) | `node scripts/notion-operator.mjs` in a local TTY | Text on one selected shared page, bounded to supported first-level blocks. |

### OpenAI API and ChatGPT are different

- **Operator action:** [OpenAI API model preview](connectors/openai-models.md) takes a project key at a hidden terminal prompt and makes one explicitly authorized model-list request. It does not use ChatGPT account credentials or call a model.
- **Setup guide:** [ChatGPT connection options](../connectors/chatgpt/index.html) explains how a separately configured MCP host connection or eligible local-app sign-in would work. Nothing here is configured just by opening the guide.
- **Browse only:** the [Developer Plugins hub](../connectors/public-app-directory/index.html) lists 15 developer workflow tools offline: three local operator previews and twelve references. A listed service that also has an OpenMind operator connector still requires its own registration, authorization and resource choice. No accounts, tokens, grants or background connections are imported.

The terminal sessions are for a local human, not automation. Terminal previews, consent links and one-time device codes can remain in terminal scrollback; use a private terminal without session recording. Nothing is sent to a model or exposed over MCP. An operator may explicitly review and save only the [selected preview as a local text attachment](connectors/selected-preview-attachment.md); no file is saved by default. Previewed document text is data, not instructions. No discovery scan, auto-import or tool execution. There is no cross-provider identity matching or shared authorization. Exit and reconnect to switch account.

## Google Drive

The local launcher serves static operator assets. Register the official browser OAuth client with the shown origin, enable the documented Google APIs and set up restricted Picker credentials per the [operator guide](connectors/google-drive.md). Explicitly load Google SDKs, connect, choose a Google Doc, then preview. The app does not implement writes, but Google's underlying `drive.file` grant is broader than read-only. Disconnect locally or revoke the Google grant. Do not run a second local service on the launcher port.

## GitHub

Create a GitHub App, enable device flow, and configure only the read-only metadata, Issues and Pull requests permissions listed in the [GitHub adapter guide](../connectors/github/README.md). Install it on selected repositories, not all repositories. The personal path is the default; the [owner-session instructions](../connectors/github/README.md#optional-openmind-sec-owner-session) cover the separate OpenMind-Sec opt-in. In your terminal environment set `OMH_GITHUB_APP_CLIENT_ID` to the public app client ID and `OMH_GITHUB_APP_ID` to its numeric app ID. The runner does not need a PAT or private key. Run `node scripts/github-operator.mjs`, confirm CONNECT, visit the displayed GitHub device site in your own browser, then return to CHECK, choose one repository and confirm READ. Closing the session forgets the local token; to revoke provider access remove it in your GitHub settings.

## Notion

Create your own public OAuth connection with only **Read content** capability, never update/insert/comment or user/email capabilities. Client registration is an operator prerequisite; no distributed client secret. Configure your private environment with `OMH_NOTION_CLIENT_ID`, `OMH_NOTION_CLIENT_SECRET`, and `OMH_NOTION_REDIRECT_URI`. Use your OS or organization’s secret injection; do not put a secret, token or callback code into shell arguments, source, screenshots, chat, a fork, or published configuration. See the [adapter details](connectors/notion-pages.md) and [official public integration guide](https://developers.notion.com/guides/connections-and-tokens/public-integrations/overview).

This local runner accepts exactly one of these pre-registered callbacks:

- `https://localhost:43720/notion/callback` with `OMH_NOTION_TLS_CERT_FILE` and `OMH_NOTION_TLS_KEY_FILE` for a private, locally trusted certificate matching localhost. The listener binds only 127.0.0.1.
- `http://127.0.0.1:43720/notion/callback` **only if Notion accepts this exact redirect in your registration**. No provider-wide loopback guarantee is assumed.

Do not turn off TLS checks or expose the port over a tunnel. If Notion does not accept either redirect, this local Notion runner is unavailable; the adapter supports an operator-provisioned confidential HTTPS host with its own callback. Such a host is not deployed or supplied here.

Run `node scripts/notion-operator.mjs`. Type CONNECT, visit the generated Notion consent URL on the same computer, share only the needed pages, and return to the terminal. The browser callback verifies the state and exchanges the code without displaying the code or tokens. Enter one shared page ID and confirm READ; partial previews are labeled. Disconnect clears local state and attempts to revoke the provider token. If revocation is not confirmed, remove the connection in Notion.

## Skills are separate

The built-in [offline skill directory](../skills/index.html) lists the Bridge's bundled documentation and existing five read-only capabilities. [skills.sh](https://www.skills.sh/) is an external place to discover skills, not an account provider or an authorization. No registry is automatically imported and no instructions execute here. Existing MCP evidence authorization and audits are unchanged.
