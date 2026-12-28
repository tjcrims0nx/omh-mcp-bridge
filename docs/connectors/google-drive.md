# Google Drive / Docs: choose and preview

This opt-in operator page opens Google's sign-in and Picker in your ordinary browser. Choose a **single Google Doc**, then press **Preview** to read a bounded plain-text export. The page never lists your Drive, edits documents, downloads binary files, or sends content to a model. This implementation does not expose a tool to an MCP client. It is a local account-connection preview, not a deployed integration.

## Run locally

With Node 22 or later, from the Bridge checkout:

```sh
node src/connectors/google-drive/serve.mjs
```

Open **http://localhost:43719/** on that same computer in a normal system browser. Do not use an embedded privileged Electron renderer, a public tunnel, or a third-party proxy. This page is not reachable from another device. It serves four static assets, not a token or data relay.

Use a Google Cloud project that you administer. Following [Google's Picker guide](https://developers.google.com/workspace/drive/picker/guides/web-picker), enable the Google Picker API and Google Drive API, configure the Google Auth consent screen, and create a **web application** OAuth client. Register the dedicated JavaScript origin `http://localhost:43719` (also register `http://localhost` if required by Google's localhost setup). Allow your test account if the OAuth app is in testing. Create a browser API key for Picker in that project; restrict it to Google's required Picker API and documented website referrers, including the exact local application origin. Follow the current Google guidance for supported referrers; do not remove restrictions to troubleshoot. The Picker project number and OAuth client must refer to the same project. This source patch does not create or register anything at Google.

1. Enter the public web client ID, matching numeric project number, and restricted Picker browser API key in the local page. **Never use a client secret, access token, account password, or service-account file.**
2. **Load Google services** fetches Google's official libraries, without reading Drive. **Connect account** opens Google's sign-in/consent popup. Google receives the account selection; the bridge does not request an email or profile.
3. **Choose a Google Doc** opens Google's Picker. Cancelling a selection discards any previous selection. **Preview selected document** reads only the chosen document, up to 256 KiB of plain UTF-8 text. Non-native documents, PDFs, other Workspace formats and documents with restricted exports are not supported.
4. **Disconnect locally** forgets the session and preview. **Disconnect and revoke Google grant** also requests provider-side revocation and reports whether Google confirmed. Closing/reloading the tab drops local state, not the Google grant. For an expired/forgotten session use [Google account connections](https://myaccount.google.com/connections) to remove access.

## Actual permissions and data flow

The sole [Google OAuth scope](https://developers.google.com/workspace/drive/api/guides/api-specific-auth) is `https://www.googleapis.com/auth/drive.file`. Google grants per-file access, which **can include edits** to files the app was granted. It is **not a provider-enforced read-only scope**. This adapter instead enforces read-only operation: it never requests broad Drive/Docs read, email, profile or offline/refresh permissions; it rejects additional scopes. Even if a Google account previously granted another file, the adapter exposes no arbitrary-ID API and will only preview the currently picked file.

Each preview performs two authenticated GETs to the fixed `https://www.googleapis.com/drive/v3/files/` path: [metadata for the selected ID](https://developers.google.com/workspace/drive/api/reference/rest/v3/files/get), then [text/plain export](https://developers.google.com/workspace/drive/api/reference/rest/v3/files/export). The metadata check enforces the selected ID, Google Doc MIME type, not trashed, and export permission. Requests reject redirects, omit cookies, don't cache, use timeouts, and cap decoded response bytes. The browser displays content as text, not HTML. Google OAuth/Picker supplies and uses a short-lived token entirely in this isolated browser page. Node, the Bridge MCP server, other providers, model prompts and logs never receive it. No tokens or file text are stored by this application.

## Verification

```sh
node --test test/google-drive-selected.test.mjs
```

These are offline SDK/Drive-response fixture and local HTTP origin checks; they cannot verify Google's consent screen, a real account or a project configuration. For live acceptance, use your own test account, a non-sensitive test Doc and an ordinary browser. Check Connect, reject consent, cancel Picker, choose the document, preview, disconnect, grant revocation and expiry. No production OAuth registration, live acceptance, MCP tool expansion or deployment is implied.

Provider references: [Google Identity token model](https://developers.google.com/identity/oauth2/web/guides/use-token-model), [JavaScript OAuth API](https://developers.google.com/identity/oauth2/web/reference/js-reference) and [PickerBuilder methods](https://developers.google.com/workspace/drive/picker/reference/picker.pickerbuilder).
