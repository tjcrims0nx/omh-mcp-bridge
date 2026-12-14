# Android bridge emulator acceptance
This CI-only Android test app compiles the same sources as the bridge JVM
module. It runs Android's HTTPS implementation on a real API 35 emulator
against an ephemeral loopback TLS fixture via adb reverse. It verifies
fixture credential enforcement and caller interruption while the server
hasn't yet replied; it does not claim server-side cancellation, production
credential storage, end-user app acceptance, or physical-device coverage.
No fixture credentials are reused outside this workflow.
