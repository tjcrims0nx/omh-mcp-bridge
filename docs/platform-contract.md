# Cross-Platform MCP Contract

This document separates three different claims:

1. **Implemented** — code exists and builds in the stated environment.
2. **Verified** — an automated test exercised the behavior in this repository.
3. **Accepted** — the complete desktop-plus-physical-mobile evidence workflow
   has been observed end to end.

The third claim is not made here. The current repository has automated SDK,
loopback-TLS, Apple, and Kotlin/JVM tests, but no physical-device acceptance
run and no production identity-provider deployment.

## 1. Evidence and trust boundary

The system exposes five read-only tools: `omjb_status`, `omjb_list_runs`,
`omjb_run_summary`, `omjb_pending_reviews`, and `omjb_compare_runs`.

The operator, not model-controlled text, chooses:

- the Python interpreter and local server path;
- the SQLite database;
- the allowlist/authorization callback;
- the audit location;
- the HTTPS endpoint and bearer token.

The host must reject a tool that is not in its allowlist before performing an
operation. The MCP server independently validates argument schemas and returns
an error result for invalid arguments. Client-side validation in
`src/schema.mjs` is an additional fail-closed check, not a replacement for
server validation.

The evidence helper is read-only. It opens SQLite using a `mode=ro` URI and
`PRAGMA query_only=ON`, uses fixed parameterized query shapes, and limits
result sizes. Tool responses and audit records must not contain prompt,
response, notes, config, credentials, or arbitrary database labels.

### Audit contract

`connectDesktopBridge` requires an `authorize` function and an absolute
`auditPath`, and writes an append-only JSONL journal. Its lower-level
`connectAuthorizedEvidence` composition accepts `authorize` and `audit`
callbacks; the desktop bridge supplies the journal-backed `audit` callback
internally.

A valid journal is a newline-delimited sequence of records. Each record has:

- a sequence number and previous-chain hash;
- a hash over the exact serialized record body (sequence, previous hash, and
  normalized event);
- an event whose phase is one of `attempted`, `denied`, `permitted`,
  `completed`, `transport_error`, `tool_error`, or `cancelled`.

An empty journal verifies with count zero and the genesis hash, so a valid
journal need not contain every lifecycle phase.

New journals and salts are created empty and exclusively, then checked before
any contents are written. On POSIX both files must be single-link regular files
owned by the current user, without group/other permission bits. On Windows
the built-in Windows PowerShell ACL APIs are used to disable inheritance and
grant only the current user full control before writing; existing files must
have that protected owner-only ACL, or opening fails closed. Windows POSIX mode
bits are not used as evidence of access control. Existing permissive files
are not silently rewritten. The containing directory must be private and
operator-owned, and privileged OS administrators are outside this boundary.
Salt content must be 64 lowercase hex characters.

`verifyJournal` accepts the exact byte stream written by the journal and detects
edits to retained records or an incomplete final record. It verifies a hash-chain
prefix; without an externally recorded expected count or terminal hash, removing
one or more complete newest records cannot be distinguished from a legitimate
earlier end of the journal. If the writer lock is left by a dead process,
automatic recovery is permitted only when the PID is provably gone (`ESRCH`) and
the remaining journal verifies. A live process, unreadable lock, or corrupt
journal must remain fail-closed.

### External checkpoint verification

An independent operator may sign a verified, closed journal snapshot using
`createAuditCheckpoint(raw, {journalId, privateKey})` from
`src/audit-journal.mjs`. The Ed25519 receipt binds a stable operator-assigned
journal identity, record count and terminal hash. The signing key must remain
outside the journal writer's trust boundary. Retain the newest receipt in a
separate trusted store and provision the matching public key independently.

Pass `auditCheckpoint: {journalId, publicKey, receipt}` in the trusted options
to `connectDesktopBridge` (or `checkpoint` to `openAuditJournal`).
The supplied receipt is verified before the journal accepts writes. The
journal may contain additional valid records after the signed prefix, but
the signed prefix must still match. Missing fields, wrong keys, wrong
journal identity and invalid signatures are rejected.

The operator can retain the latest receipt in an independently administered
filesystem store using `publishAuditCheckpoint(path, raw, {journalId, privateKey,
initialize: true})` for explicit first-time initialization. Thereafter omit
`initialize`: publication verifies the previous signed prefix, rejects rollback
or a divergent prefix, and replaces the receipt atomically under an exclusive
publication lock. A leftover lock requires operator review. The receipt file
is synced before replacement. POSIX publication must sync the directory even
when retrying the same checkpoint. If the first initialization reports a sync
error after replacing the receipt, retry normally without `initialize`. Windows
and remote filesystems require a separately verified storage durability policy.

Pass `auditCheckpointStore: {path, journalId, publicKey}` to
`connectDesktopBridge` (or `checkpointStore` to `openAuditJournal`) to load the
current receipt on each open, while holding the journal writer lock. Missing,
malformed or invalid receipts fail closed. Do not pass both a direct receipt and
a store. The host must have read-only access to the independently controlled
store, and the signer must use a verified snapshot from a closed journal.
The library cannot provision those access controls or prove that a mounted
store is independent. A second file under the writer's own account is not
independent storage.

This is opt-in. Omitting both checkpoint sources preserves the legacy
hash-chain-only behavior. Records after the newest independent receipt are
not protected against truncation; rollback of the receipt store itself is
outside the guarantee. The operator must enforce trusted-store freshness,
backup durability, and publication cadence. No private signing key belongs
in the bridge, renderer or model context.

An `args_digest` is optional. It is a salted SHA-256 correlation value, not a
MAC and not proof of authenticity. The audit is not a complete record of data
access; it does not include the requested or returned evidence contents.

## 2. MCP transport semantics

### Shared endpoint rule

All clients accept exactly the endpoint forms represented in
`test-vectors/tokens.json`:

- HTTPS only, with a host;
- no username/password in the URL;
- no query or fragment;
- normal URL parsing for path and port.

Reject `http:`, userinfo, query, fragment, and unparsable values. A valid URL
may contain a path and a non-default port.

### Shared bearer-token rule

A token must be non-empty and must not contain whitespace or control
characters forbidden by `test-vectors/tokens.json`. The shared vector is the
source of truth. It rejects ECMAScript whitespace/line terminators, C0 controls,
DEL, and examples such as non-breaking space, line separator, and
ideographic space. It permits printable non-ASCII characters, quotes,
apostrophes, and punctuation such as `tokén123` and
`sym!@#$%^&*()`.

A client must not silently trim a token or URL. The host must receive the
configuration error rather than sending a different credential.

### HTTP and session behavior

Implementations use the MCP Streamable HTTP shape:

- `Authorization: Bearer <token>`;
- `Accept: application/json, text/event-stream`;
- a JSON request body for `initialize`, `notifications/initialized`,
  `tools/list`, and `tools/call`;
- optional `Mcp-Session-Id` propagation after initialization;
- protocol version header after the server's negotiated result where
  required;
- request IDs carried by `initialize`, `tools/list`, and `tools/call` messages.

Response correlation differs by implementation:

- Kotlin routes responses by JSON-RPC ID; `outOfOrderResponsesCorrelateById`
  verifies that out-of-order responses match their requests.
- The JS SDK transport owns request/response correlation.
- Swift accepts the last JSON payload from a JSON or SSE response and does not
  check that its response ID equals the request ID. No Swift mismatched-ID test
  is claimed.

Response handling must satisfy these rules:

- parse `application/json` or `text/event-stream`;
- ignore SSE comments and ignore `event:`/`id:`/`retry:` fields when extracting
  JSON data;
- accept CRLF and bare-CR line endings and multi-line `data:` fields;
- support the terminal frame even if it has no trailing blank line;
- follow pagination cursors until all results are collected;
- return the raw HTTP status to the high-level client instead of treating
  401/403/404 as a transport failure.

At the client layer:

- 401 and 403 are authentication/authorization failures;
- 404 **without** an associated session is an ordinary HTTP error;
- 404 for a request that actually sent a session means the session may have
  expired in the Swift and Kotlin clients: clear old session state, re-run
  initialize and `notifications/initialized`, then retry the original request
  once with the new session. A second 404, an initialization failure, or a
  non-2xx retry response is an error, not a reason to loop.
- Swift resends the original serialized request body, preserving its method,
  logical arguments, and JSON-RPC request ID. Kotlin re-invokes the logical
  request, rebuilding the body and allocating a fresh JSON-RPC request ID. Both
  retries use the current session. Swift's test asserts the preserved ID;
  Kotlin's recovery test checks the method sequence, sessions, and result, but
  does not assert the ID relationship.
- JS exposes the MCP SDK's transport/session behavior rather than the mobile
  clients' custom recovery path. Its `drop-session` case verifies that an SDK
  client using the dropped session fails and a newly initialized SDK client
  succeeds; it is not an automatic-retry test.
- Recovery applies to request calls, not notifications. Swift and Kotlin check notification HTTP status without a session-replay path.
  Swift includes failed-notification handshake tests.
- Cancellation is platform-specific rather than a uniform transport contract:
  - JS tests a pre-aborted evidence call and an in-flight HTTPS abort observed
    by the server.
  - Kotlin checks interruption at API boundaries and isolates blocking HTTPS I/O
    in a bounded worker pool. Interrupting the caller cancels its wait and
    requests connection cleanup without waiting for disconnect. A loopback
    TLS fixture tests interruption while the server response is pending.
    Server-observed cancellation and Android device behavior remain unverified.
  - Swift checks task cancellation and maps cancellation from URLSession.
    Lifecycle tokens reject responses after close or explicit reinitialization.
    Tests cover suspended requests and URLSession cancellation via URLProtocol;
    physical-device and remote-server cancellation acceptance remain outstanding.

### HTTPS and redirects

The harness tests pin the endpoint to one origin and path, reject redirects,
and require normal certificate and hostname verification. A test must not set
`NODE_TLS_REJECT_UNAUTHORIZED=0` to make a TLS case pass. The negative TLS case
uses an independently generated CA and must fail specifically because that CA
is not trusted, not because the certificate is malformed.

Token auth is independently checked. The loopback HTTPS test exercises a real
MCP SDK server over Node `https`, including a wrong-token 401, auth failure,
redirect rejection, cancellation, session expiry, and off-origin/wrong-path
rejection. That is real TLS transport coverage, not a production PKI test.

## 3. Platform implementation and verified scope

| Platform | Implemented client | Automated coverage now | Not yet accepted |
|---|---|---|---|
| Desktop JS / Node 22+ | SDK stdio and Streamable HTTP; strict schema, auth callback, hash-chain audit, cancellation | Real stdio and real loopback TLS SDK integration | Deployment against a remote production endpoint / identity provider |
| Apple Swift package | `HTTPSClient`, `MCPClient`, SSE parsing, session recovery | 24 Swift tests on macOS; generic iOS Simulator compile; URLProtocol tests for real transport code path | XCTest on a physical iPhone/iPad; Keychain, app lifecycle, device networking |
| Android Kotlin/JVM | `HttpsTransport`, `McpClient`, shared token/URL rules | JVM unit tests including session retry, SSE, auth errors, cancellation, vectors | Android app/AAR instrumentation, emulator/device run, Keystore, Network Security Config |

A scripted transport test is useful for testing state transitions, but it does
not count as a live network test. The generic iOS Simulator build is a compile
check, not proof that XCTest ran on a simulator. The Kotlin module uses
Android-compatible APIs; because it is a `kotlin("jvm")` module, it is not an
Android application or APK.

## 4. Shared parity vectors

The file `test-vectors/tokens.json` is the normative fixture. Each language
contains a test that reads it and asserts the same valid/invalid outcomes:

- `test/tokens.test.mjs`;
- `mobile/ios/Tests/OMHMCPTests/VectorTests.swift`;
- `mobile/android/src/test/kotlin/omhmcp/VectorTest.kt`.

Kotlin also checks every ECMAScript whitespace code point and supplementary
Unicode characters. A change to the vector semantics requires changing the
fixture and all three consumers, not only the implementation in one language.

## 5. Required verification matrix

From the repository root:

```sh
# Complete local matrix, including TLS and lockfile checks
bash scripts/verify-all.sh

# Focused JS checks (absolute Python interpreter required)
TEST_PYTHON="$(command -v python3)" npm run check
TEST_PYTHON="$(command -v python3)" npm test

# Apple package tests (macOS)
swift test --package-path mobile/ios

# Apple generic simulator compile, not a test run
cd mobile/ios && xcodebuild -scheme OMHMCP \
  -destination 'generic/platform=iOS Simulator' \
  CODE_SIGNING_ALLOWED=NO build

# Android-compatible JVM client tests, not Android instrumentation
cd mobile/android && ./gradlew test
```

The current full matrix reports 20 passed and 0 failed. That result includes
26 JS tests, 24 Swift tests, and 35 Kotlin/JVM tests plus build and policy
checks. It does not imply that all 20 checks are protocol tests or that every
language has the same number of tests.

For a physical deployment, additional acceptance work is required: real
credentials, OS trust stores, network changes, app lifecycle, secure credential
storage, and a desktop-plus-mobile comparison of the same evidence scenario.
Do not infer that a loopback `echo` tool test proves the five OMJB evidence
tools work on a physical device.