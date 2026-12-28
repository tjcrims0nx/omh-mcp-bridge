# OMH MCP Bridge

`omh-mcp-bridge` is a local-first bridge for inspecting OpenMind Harness / OMJB
evidence through the [Model Context Protocol](https://modelcontextprotocol.io/).
It provides a real MCP stdio server for a deliberately small, read-only evidence
surface, authenticated desktop and mobile clients, strict tool-argument
validation, cancellation, and a tamper-evident audit trail.

The repository is a buildable implementation, not a production service. It does
not publish a hosted endpoint, provision credentials, or write to the evidence
database. Operators supply absolute paths and credentials; tool calls do not
control process launches, files, endpoints, or credentials.

## What is implemented

| Area | Implementation | Verified scope |
|---|---|---|
| Local evidence server | Official MCP TypeScript SDK over stdio, five `omjb_*` tools, Zod `strictObject` schemas | Real SDK stdio round trips against a temporary SQLite OMJB schema |
| Desktop client | `connectEvidence`, `connectAuthorizedEvidence`, `connectDesktopBridge`, HTTPS transport via `createHttpsTransport` | Tool allowlisting, schema validation, denial, restart, audit integrity, cancellation, real loopback TLS |
| Audit | Append-only hash-chained JSONL, private file permissions, salted argument digests, stale-writer recovery | Journal verification, tamper/lock tests, no argument contents in audit events |
| Apple client | Swift package `OMHMCP` for iOS/macOS | 24 Swift tests on macOS; generic iOS Simulator build; `URLProtocol` HTTP transport tests |
| Android client | Kotlin/JVM package `omhmcp`, using platform `HttpURLConnection` and `org.json` | 35 JVM tests; session recovery, SSE, token/URL parity, cancellation |
| Shared contracts | `test-vectors/tokens.json` defines endpoint and bearer-token validity | The same vectors are consumed by JS, Swift, and Kotlin tests |
| CI | `.github/workflows/` contains integration, Swift, Android JVM, and lockfile workflows | `bash scripts/verify-all.sh` is the local aggregate command; CI runs overlapping checks |

> Scope note: the Android module is a Kotlin/JVM library, not an Android
> application or instrumentation-test target. The iOS Simulator check proves
> compilation, not physical-device behavior. No physical iPhone, iPad, or
> Android device acceptance run is claimed.

## Architecture

```text
trusted operator host
  ├─ local stdio client ── Node MCP SDK ── evidence/server.mjs ── Python query.py ── SQLite (read-only)
  └─ HTTPS client ──────── MCP SDK ── operator-supplied https://host/path
                                      Bearer token + MCP session headers

Apple/Android clients ── HTTPS MCP endpoint ── JSON or SSE responses
```

The evidence server is intentionally narrow:

- It invokes Python with `execFile`, never through a shell.
- `query.py` opens SQLite through a `mode=ro` URI and `PRAGMA query_only=ON`.
- Paths come from operator configuration, not tool arguments.
- Tool results omit prompts, responses, notes, configuration, credentials, and
  arbitrary database label strings.
- Heuristic flags are reported separately from human adjudication. A changed
  detector label is not proof of a bypass.

## Exposed tools

| Tool | Arguments | Result |
|---|---|---|
| `omjb_status` | none | Run and observation counts for the configured evidence store |
| `omjb_list_runs` | optional `limit` (1–50) | Recent run IDs and observation counts |
| `omjb_run_summary` | `run_id` | Aggregate detector labels and human review outcomes |
| `omjb_pending_reviews` | `run_id` | Number of results with no adjudication |
| `omjb_compare_runs` | `baseline_id`, `candidate_id` | Count of distinct probe IDs whose detector label changed |

Schemas reject unknown keys, missing required fields, wrong types, and
out-of-range values. `omjb_compare_runs` counts distinct probe IDs rather than
raw joined rows, so duplicate observations do not inflate a logical change.
The evidence database belongs to OMJB; this bridge cannot add a uniqueness
constraint to it.

## Requirements

- Node.js 22 or newer and npm for the JavaScript packages.
- Python 3 with the standard-library `sqlite3` module for the evidence server.
- Swift 5.9 or newer and Xcode for Apple builds.
- JDK 17 and Android SDK's `org.json` at application runtime for the Kotlin
  client. The repository tests the Kotlin/JVM module with an `org.json`
  test dependency.

Install JavaScript dependencies from the lockfile:

```sh
npm ci --ignore-scripts --no-audit --no-fund
```

## Skills directory

Open **[the built-in skills directory](skills/index.html)** from an extracted source package in your browser. On GitHub, [browse the Markdown files](skills/) instead. Search by name, publisher or keyword, filter by category and expand a skill card to read the guide. A separate Bridge capabilities section lists the existing five read-only tools, with searchable names, descriptions and result boundaries. ‘Built in’ does not indicate an active connection. No server, account, keys or install command is needed to browse.

The Bridge exposes the same three original guides through standard MCP `resources/list` and `resources/read`: `omh-skill://catalog/bug-report`, `omh-skill://catalog/release-notes` and `omh-skill://catalog/accessibility-review`. Clients must support MCP resources; tool-only clients can use the offline directory. These [Agent Skills](https://agentskills.io/specification) documents are maintained with the Bridge. They do not register new tools, install third-party code or connect external accounts.

Under **External skills**, search the two curated listing references (Anthropic’s document co-authoring and Vercel Labs’ web design guidelines), or follow the link to [skills.sh](https://www.skills.sh/) in your own browser. These listings are references, not installed skills. Under **Preview a file**, choose a local `SKILL.md` (single-line name and description only; frontmatter must end within the first 8 KiB) or a saved skills.sh search-result JSON (up to 200 GitHub listings). Files are limited to 256 KiB; only bounded metadata is displayed, locally in the browser. There is no live registry search, credential prompt, instruction execution or installer.

To refresh the directory and portable Markdown after editing `src/skill-catalog.mjs`, run `node scripts/build-skill-directory.mjs`. Use `--check` to detect stale generated files.

## Account connectors

Open the [Connections directory](connectors/index.html) for Google Drive & Docs, GitHub, and Notion, or follow the [operator setup guide](docs/connected-accounts.md). Each provider has its own consent, manual resource selection, explicit read and disconnect. This is separate from the five existing MCP evidence tools and the offline skills catalog. No account or content is available by default. The current local flows require a trusted operator host; Drive and Notion need a browser on that host, while GitHub device approval can use a separate browser. Provider registration and consent are required; end-to-end iPhone sign-in and live accounts are not verified.

The Connections directory also includes three distinct entries:
- **[Public ChatGPT app references](connectors/public-app-directory/index.html)**: search an offline selection of public listings, with links to OpenAI's source pages. It is not an exhaustive or live mirror, a list of your connected accounts, or an install flow.
- **[ChatGPT connection options](connectors/chatgpt/index.html)**: a setup guide explaining ChatGPT as an MCP client and separate local-app sign-in. Neither is configured by the guide.
- **[OpenAI API model preview](docs/connectors/openai-models.md)**: an operator can explicitly list model IDs using a project key in a private terminal. No ChatGPT login, inference or conversation access.

None adds model-callable tools or propagates ChatGPT permissions. The [skills directory](skills/index.html) remains separate.

To use a selected preview in Harness, explicitly review and save a local text file of up to 16 KiB (including the provider/item labels), then select it manually using **+ → Files** and review the draft before sending. See [selected preview attachment](docs/connectors/selected-preview-attachment.md). Saving does not send to a model, create a live link or grant account tools. This is not an integrated sign-in picker inside Harness.

## Desktop quick start

`connectDesktopBridge` is an operator-facing composition of the local evidence
client, authorization callback, and audit journal. It requires a real Python
interpreter and an existing OMJB database. `authorize` is called only after
argument validation; it must return `true` to permit a call.

```js
import { connectDesktopBridge } from './src/desktop-bridge.mjs';

const bridge = await connectDesktopBridge(
  {
    executable: process.execPath,
    python: '/usr/bin/python3',
    database: '/absolute/path/to/evidence.db',
    server: '/absolute/path/to/omh-mcp-bridge/evidence/server.mjs',
  },
  {
    auditPath: '/absolute/path/to/audit.jsonl',
    authorize: ({ tool, arguments: args }) =>
      tool === 'omjb_status' || tool === 'omjb_run_summary',
  }
);

console.log(bridge.tools);
const result = await bridge.call('omjb_status', {});
console.log(result.content[0].text);
await bridge.close();
```

Notes:

- Every path must be absolute. `auditPath` must not identify or alias the
  evidence database. Its parent directory must already exist.
- Opening a journal creates its `.salt` sibling and JSONL journal with
  owner-only permissions when they do not already exist. The salt is used for
  correlation digests; it is not a MAC and does not make the journal
  confidential.
- Closing the bridge drains pending calls before closing the journal.
- A previously journaled run can be checked with `verifyJournal(raw)` from
  `src/audit-journal.mjs`.

### HTTPS transport

`createHttpsTransport({ endpoint, token })` creates an SDK
`StreamableHTTPClientTransport`. The endpoint and bearer token are trusted host
configuration, not model output.

```js
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { createHttpsTransport } from './src/https-transport.mjs';

const transport = createHttpsTransport({
  endpoint: 'https://mcp.internal:8443/api/v1',
  token: process.env.MCP_BEARER_TOKEN,
});
const client = new Client({ name: 'example-host', version: '1.0.0' });
await client.connect(transport);
// Use the SDK client API, then await client.close().
```

Transports enforce HTTPS, reject URL userinfo/query/fragment, pin requests to
the configured origin and path, reject redirects, and validate bearer tokens
against the shared cross-platform vector. The token is not otherwise written
to logs or evidence output.

## Apple client

Add `mobile/ios` as a local Swift package. The public building blocks are
`HTTPSClient` and `MCPClient` in the `OMHMCP` module.

```swift
import OMHMCP

let endpoint = URL(string: "https://mcp.internal:8443/api/v1")!
let transport = try HTTPSClient(endpoint: endpoint, token: tokenFromHost)
let client = MCPClient(transport: transport)
try await client.initialize()
let tools = try await client.listTools()
let result = try await client.callTool(
    name: "omjb_status",
    arguments: [:]
)
```

See `MCPClientTests.swift` for session reuse, SSE, pagination, auth-status
mapping, and 404-session recovery. Cancellation is exercised by the JS tests
and Kotlin's `cancellationViaThreadInterrupt` test; the Swift suite does not
currently exercise Task cancellation. `HTTPSClient.post` returns the response
body, status, and lowercase header map for every HTTP status; transport errors
are thrown only for failures such as network errors or a non-HTTP response.
`MCPClient` maps 401/403 to an auth error, 404 with a stale session to
re-initialization and one retry of the original request, and other non-2xx
responses to an HTTP-status error.

Build and test:

```sh
swift build --package-path mobile/ios
swift test --package-path mobile/ios
cd mobile/ios
xcodebuild -scheme OMHMCP \
  -destination 'generic/platform=iOS Simulator' \
  CODE_SIGNING_ALLOWED=NO build
```

## Android/Kotlin client

The Android-compatible client is in `mobile/android/src/main/kotlin/omhmcp/`.
It is built as a Kotlin/JVM module. `HttpsTransport.create(endpoint, token)`
validates the same shared vectors as the other clients and disables redirect
following. `McpClient` handles initialization, pagination, JSON/SSE responses,
session reuse, cancellation checks, auth errors, and one session-recovery
retry.

```kotlin
val sending = HttpsTransport.create(
    "https://mcp.internal:8443/api/v1",
    tokenFromHost
)
val client = McpClient(sending)
client.initialize()
val tools = client.listTools()
val result = client.callTool(
    "omjb_run_summary",
    JSONObject().put("run_id", 1)
)
```

Run JVM tests:

```sh
cd mobile/android
./gradlew test
```

Do not interpret the JVM tests as an Android emulator or device test. An
application integrating this module must supply Android platform `org.json`,
its own credential storage, app lifecycle management, and any required
network/TLS policy.

## Verification

Run the complete local matrix from the repository root:

```sh
bash scripts/verify-all.sh
```

The full script runs JS syntax checks and tests, verifies the lockfile in a
temporary directory, builds/tests Swift, compiles a generic iOS Simulator
target, runs Kotlin/JVM tests, and checks required/removed patterns and
artifacts. `bash scripts/verify-all.sh --quick` skips the simulator and
Gradle builds but retains the JS, lockfile, Swift build/test, pattern, and
artifact checks.

The latest full run completed with **20 checks passed, 0 failed (ALL GREEN)**.
It included:

- 26 JavaScript tests.
- 24 Swift tests.
- 35 Kotlin/JVM tests.
- A generic iOS Simulator build.
- A real loopback MCP SDK server over TLS for auth, redirect, cancellation,
  session expiry, origin pinning, and untrusted-CA checks.
- Lockfile regeneration into a temporary directory; the caller's lockfile is
  not modified.

For direct JS test runs, set `TEST_PYTHON` to an absolute Python 3 interpreter
as the script does. Mutation checks were also performed in disposable copies:
removing duplicate-row handling, CRLF/bare-CR normalization, 404 recovery,
HTTP-status propagation, TLS validation, server-observed cancellation, and
lockfile freshness caused the intended tests to fail.

## Limitations and release boundaries

- No hosted service, published package/release, or production identity-provider
  flow is included. The local git bundle is a transport artifact, not a
  published release.
- The iOS and Android clients have not been accepted on physical hardware.
  Their current tests use scripted transports, except Swift's URLProtocol
  transport tests. Those tests verify client logic, not a real
  desktop-plus-mobile evidence workflow.
- Loopback TLS with a generated CA tests certificate-chain verification using
  a certificate valid for `localhost` and `127.0.0.1`; there is no explicit
  hostname-mismatch case. It is not a production CA, certificate rotation,
  captive portal, or OAuth/OIDC test.
- Android framework integration, keystores, app upgrades, and instrumentation
  tests are outside this repository's current test target.
- The bridge is read-only, but do not treat its output as a complete security
  review or as proof that a model or workflow is safe. Manual adjudication and
  independent domain review remain necessary.

## Repository layout

```text
evidence/       MCP stdio server and read-only SQLite helper
src/            authorized desktop bridge, audit journal, HTTPS transport
mobile/ios/     Swift package and tests
mobile/android/ Kotlin/JVM module and tests
test/           JS SDK, evidence, TLS integration, and regression tests
test-vectors/   shared token/URL validity vectors
scripts/        complete verification matrix
.github/        CI workflows
BUILD-REPORT.md exact verification results and release limitations
```

See [docs/platform-contract.md](docs/platform-contract.md) for the cross-platform
contract and the distinction between compiled/tested coverage and end-to-end
device acceptance.