# Notion: read a selected page

This optional host-only adapter connects one user's Notion account and returns a **plain-text preview of a user-selected page**. No page search, background sync, traversal, arbitrary URL fetch, writes, file downloads, or automatic tool calls. It does not change the stdio evidence server's existing tools. Reading a preview is separate from letting an assistant see it.

## Register and authorize

1. The operator registers an OAuth integration in the Notion developer portal, with **Read content** only and no insert, update, comment or user-info permissions. Register the exact callback URL (HTTPS, or a fixed-port local 127.0.0.1 callback where Notion permits that redirect). Disable optional template duplication. The adapter cannot alter or attest portal settings.
2. Instantiate `createNotionPageConnector({ clientId, clientSecret, redirectUri })` from `src/connectors/notion-pages.mjs` **once per user/session** in a confidential, trusted process. A production multi-user distribution needs a confidential host/broker that owns the registration: never embed a shared secret in a desktop binary or browser app. A private self-managed operator can configure their own integration locally. Do not put secrets, callbacks or grants in chat, logs, source control, renderer state or command-line arguments.
3. On the user's **Connect** action, open the URL from `beginAuthorization()` in the system browser. Notion shows the account, permissions and page picker. Choose the intended pages; selecting a parent can grant access to descendants on Notion, but this adapter never follows them.
4. On the registered callback in that **same** session, pass its full URL to `finishAuthorization(url)`. The adapter checks the registered origin/path and expiring single-use state and exchanges the code via Notion. The host must authenticate its operator, protect its UI actions against CSRF, avoid logging callback queries, and display completion only on success.
5. Ask the operator for the exact shared page's 32-hex or hyphenated UUID. On confirmed selection call `selectPage(id)`; no data is retrieved. On explicit **Preview** call `await readSelectedPage()` to retrieve only that page's title and up to 25 top-level blocks. The UI must show returned strings as inert text, not as HTML, shell input or instructions. A missing/unshared page is not an invitation to search the workspace.

## Limits and lifecycle

Responses are limited to 256 KiB per data request, 1,024 title and 16,384 body UTF-16 units. Truncation, non-text content and nested content are marked `partial`. No cursor, link or embedded asset is followed. Service errors are redacted. The transport refuses redirects, uses fixed HTTPS routes at api.notion.com and sends API version 2026-12-01. All grants, state and page selection are session-only. No analytics or account profile is collected or returned. The API's standard responses may transiently contain other page properties or metadata; only the bounded projection is returned. The selected page id and preview are private user data.

`status()` indicates local session state, not an active provider health check. `refreshAuthorization()` is explicit; Notion sometimes returns no refresh token, in which case the user must reconnect. No automated polling or retries. `disconnect()` immediately forgets local grants, aborts reads, and attempts Notion token revocation. If revocation is unconfirmed, or the process exits without Disconnect, use Notion's connection settings to remove access. A process crash cannot guarantee remote revocation. An expired state or interrupted exchange requires fresh consent.

## Offline verification

Run `node --test test/notion-pages.test.mjs` (Node 22+). These fixtures run through the same public adapter entry points and never use production credentials. They do not verify a registered integration, the native consent screen, a live workspace, or the host UI.

Official API: [authorization and page selection](https://developers.notion.com/guides/authorization/overview), [token exchange](https://developers.notion.com/reference/create-a-token), [API access](https://developers.notion.com/reference/intro), [block children](https://developers.notion.com/reference/get-block-children), [revocation](https://developers.notion.com/reference/revoke-token).
