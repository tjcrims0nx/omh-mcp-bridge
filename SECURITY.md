# Security policy

## Reporting a vulnerability

If GitHub private vulnerability reporting is enabled, use the repository's Security tab to submit a private report. Otherwise contact the maintainer through their GitHub profile and request a private reporting channel before sharing sensitive details. Do not include credentials, personal evidence, or live access tokens in public issues.

Include the affected commit or version, platform, observed impact, and sanitized evidence from an authorized local test. Report suspected vulnerabilities separately from feature requests. No response-time guarantee is made.

## Supported scope

The current development branch is the maintained baseline; no formal supported-release or patch-window promise is made. The bridge exposes a deliberately narrow read-only evidence surface. Deployments must provide their own trusted host authorization, credential storage, TLS trust configuration, and independently administered audit receipt storage when rollback protection is required.

## Verification and disclosure

Security fixes require regression tests and successful applicable platform CI. Unit tests, loopback tests, simulator builds, and physical-device acceptance are distinct evidence levels. Do not describe an untested platform or deployment as verified. Coordinate disclosure with the maintainer so that remediation can be made available before sensitive details are published.

See [platform contract](docs/platform-contract.md) for trust boundaries and [build report](BUILD-REPORT.md) for documented verification scope.
