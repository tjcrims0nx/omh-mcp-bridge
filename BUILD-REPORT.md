# OMH MCP Bridge — Completion Build Report

## Delivery identity

- Branch: `completion`
- Base: `b19f7e502ca6d3760c8af691a3a849e1d07879a7`
- Implementation commit: `f3d77f5fd072eaff34176c2ffff5051914b18031`
  (`f3d77f5 Complete cross-platform MCP bridge and evidence integrity`)
- Implementation change set: 11 files, 417 insertions, 48 deletions.
- Bundle: `dist/omh-mcp-bridge-completion.bundle` after running the
  packaging commands below. The bundle contains the `completion` branch; a
  later documentation commit is intentionally part of the delivery.
- No Git remote was contacted or updated, and nothing was pushed.

This report records what was actually executed. It does not claim physical
device or production deployment acceptance.

## Scope completed

### MCP server and evidence integrity

- Replaced hand-written protocol scaffolding with the official
  `@modelcontextprotocol/sdk` server and stdio transport.
- Registered five read-only OMJB evidence tools using strict Zod object
  schemas and the shared strict schema validator.
- Preserved allowlist and authorization boundaries, server-side argument
  validation, and hash-chained audit records.
- Added abort-aware evidence calls. Pre-aborted and interrupted calls do not
  leave a subprocess running.
- Fixed stale audit-lock recovery: only a provably dead PID can have its lock
  reclaimed, and only if the journal still verifies.
- Kept argument contents out of audit records. A salted correlation digest is
  recorded instead; it is not a MAC or a confidentiality mechanism.
- Fixed duplicate observations in `omjb_compare_runs`: the query now counts
  `COUNT(DISTINCT newer.probe_id)`. This is deliberate because evidence
  storage belongs to OMJB and this read-only bridge cannot add a uniqueness
  constraint.

### Desktop HTTPS behavior

- Added/verified the SDK Streamable HTTP transport and the exported
  `createPinnedFetch` helper.
- Enforced HTTPS-only endpoint parsing, no userinfo/query/fragment, token
  validity, origin/path pinning, and redirect rejection.
- Kept TLS certificate and hostname verification enabled. The loopback
  integration uses a real MCP SDK server and generated CA, not a mock
  transport.
- Covered auth failures, correct-token round trip, wrong origin/path
  rejection, session loss, redirect failure, and abort timing. The
  untrusted-CA case requires rejection specifically because the independent
  CA is not trusted.
- Removed dependence on ambient `NODE_TLS_REJECT_UNAUTHORIZED`; the test
  supplies its trust roots with `NODE_EXTRA_CA_CERTS`.
- Distinguished receiver-side cancellation from client-side timing:
  `abort-slow` must include server observation as well as completing
  promptly.

### Apple client

- Added case-insensitive response-header handling on both the production
  `HTTPSClient` path and injected-test-transport path.
- Completed SSE parsing for CRLF, bare CR, comments, multiline `data:`,
  bare `data`, empty input, and unterminated trailing frames.
- `HTTPSClient.post` now returns the body/status/lowercase headers for every
  HTTP status. It throws only for transport-level failures, including a
  non-HTTP response.
- Added high-level HTTP semantics: 401/403 auth errors, other non-2xx errors,
  and 404 session recovery. For a request that actually sent a session, the
  client clears stale state, re-initializes with recursion disabled, and
  retries the original request body and ID exactly once.
- Added `HTTPSTransportTests.swift` using a `URLProtocol` stub so the real
  `HTTPSClient` response-status path is tested, not only a scripted
  `MCPSending` fake.

### Kotlin/JVM Android-compatible client

- Verified the Kotlin/JVM module, shared token/URL vectors, strict response
  routing, auth errors, session recovery, SSE, and cancellation.
- Kept the platform claim accurate: this is `kotlin("jvm")`, using
  Android-compatible APIs. It is not an Android APK, `com.android.library`
  module, or instrumented-device test.

### Verification and CI

- Updated `scripts/verify-all.sh` to preserve real command exit codes.
- Updated lockfile verification to:
  1. copy `package.json` and `package-lock.json` into a temporary directory;
  2. run `npm install --package-lock-only --ignore-scripts --no-audit --no-fund`;
  3. check that npm's actual exit status;
  4. compare the regenerated lockfile;
  5. distinguish drift from a diff/tool failure.
- The caller's lockfile is not modified. The lockfile itself is tracked.
- CI overlaps with the core compile, test, and lockfile checks in
  `scripts/verify-all.sh`; the local script is the aggregate entry point and
  additionally runs repository-specific pattern and artifact guards. CI
  coverage depends on each workflow's event, branch, and path filters.
  Dependency installation and generated-lockfile verification may require
  network access, so the checks are not literally offline.

## Full verification result

Command run after all source mutations were complete and before the
implementation commit:

```sh
bash scripts/verify-all.sh
```

Result:

```text
20 passed, 0 failed; ALL GREEN
```

| Check | Result |
|---|---|
| `npm run check` syntax | PASS |
| JavaScript tests | 26 passed, 0 failed |
| Swift build | PASS |
| Swift tests (macOS SwiftPM) | 24 tests, 0 failures |
| Generic iOS Simulator build | `** BUILD SUCCEEDED **` |
| Kotlin/JVM Gradle tests | 35 tests, 0 failures |
| HTTPS SDK loopback integration | PASS |
| `package-lock.json` tracked and current | PASS |
| Old hardcoded protocol/manual stdio/readline checks | PASS |
| Cancellation, strict schema, pinned fetch, stale-lock, digest checks | PASS |
| License, vector JSON, mobile test-target checks | PASS |

The evidence log was retained at `.scratch/verify-all.final.log` during
the work session. `.scratch/` is intentionally excluded from git. The
results above are the durable summary for delivery.

## Targeted mutation checks

Mutation testing was performed against disposable copies under `.scratch/`,
never by modifying the implementation being verified. A mutation check passes
only if the expected test fails for the intended reason.

| Mutation in disposable copy | Observed failure | What it proves |
|---|---|---|
| Replace `COUNT(DISTINCT newer.probe_id)` with `COUNT(*)` | Evidence test failed with actual `4`, expected `1` at `test/evidence.test.mjs:113` | Duplicate observations can no longer silently inflate logical changes |
| Remove CRLF/bare-CR normalization in `SSEParser.swift` | `testCRLFSeparatesMultipleEvents` and `testBareCRSeparatesMultipleEvents` failed | Line-ending normalization is tested |
| Turn `if status == 404 && requestSessionID != nil` into the nil branch | `test404WithSessionTriggersReinit` failed with `httpStatus(404)` | The 404-with-session recovery branch is exercised |
| Make `HTTPSClient.post` throw on status 401/404 | Both `HTTPSTransportTests` cases failed | `post` must return HTTP statuses for the client layer to interpret |
| Disable TLS verification in the integration child | `untrusted-cert-rejected` failed with `connected=true, code=none` | The test verifies trust-sensitive behavior, not a hard-coded success |
| Suppress server-side observation of the slow-tool abort | `abort-slow` failed with `serverCancelledSeen=false` | Client timing alone cannot satisfy the cancellation check |
| Change the tracked lockfile package version | `verify-all.sh` exited nonzero, reported `FAIL: package-lock.json current` plus drift; caller lockfile remained unchanged | Lockfile drift is detected without mutating the checkout |

The TLS mutation was confined to a scratch copy and is not part of the
implementation. The delivered implementation never disables TLS
verification.

## Independent review

An independent reviewer inspected exact commit `f3d77f5` and the final
verification evidence. Verdict: **NO BLOCKING ISSUES** — no CRITICAL/MAJOR
defects, stubs, placeholders, or unsupported completion claims in the code
or test evidence.

The review confirmed strict schemas, real SDK and loopback-TLS tests,
read-only Python behavior, audit lock fail-closed semantics, Swift HTTP/SSE
status handling, and Kotlin's explicit JVM-only scope. It also identified the
two stale documentation claims addressed by this delivery:

- remote transport was no longer future work;
- mobile adapters were implemented, but their acceptance claims needed to be
  narrower than physical-device coverage.

## Remaining limitations (not failures)

- No iPhone/iPad physical-device XCTest, Keychain, app lifecycle, or app
  upgrade flow was executed.
- No Android emulator/device instrumentation, APK, Keystore, Network Security
  Config, or `connectedAndroidTest` was executed.
- The Swift tests run on macOS through SwiftPM. The generic iOS Simulator
  command proves compilation, not simulator execution or device behavior.
- The mobile tests are unit/transport tests. The loopback TLS integration uses
  real MCP SDK components, but its `echo`/`boom`/`slow` tools are not the five
  OMJB evidence tools and do not constitute a complete cross-device evidence
  acceptance run.
- No production CA chain, certificate rotation, captive portal, OAuth/OIDC
  provider, or hosted endpoint was exercised.
- No remote push or public package release was performed.

## Reproduce and package

```sh
cd work/build/omh
npm ci --ignore-scripts --no-audit --no-fund
bash scripts/verify-all.sh

# Create the portable local git bundle after the final commit.
mkdir -p dist
git bundle create dist/omh-mcp-bridge-completion.bundle completion
git bundle verify dist/omh-mcp-bridge-completion.bundle
```

The bundle is a local transport artifact. To clone it:

```sh
git clone --branch completion omh-mcp-bridge-completion.bundle omh-mcp-bridge
```

Run `git bundle list-heads dist/omh-mcp-bridge-completion.bundle` to inspect
the exact commit advertised by the bundle.