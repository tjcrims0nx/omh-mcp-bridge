# Linux audit receipt deployment preflight

Use separate, unprivileged OS identities for the offline signing operator and
the Harness/Bridge journal writer. Only the signing operator controls the
receipt directory and latest receipt. The writer needs read access to the
receipt and public Ed25519 key, but must not be able to alter or replace either
path. Keep the signing private key outside the writer's host access and never
put it in Harness or in this preflight. Independently approve the expected
signer UID, journal ID and public key before running the command.

The operator initializes a receipt over a nonempty, closed journal snapshot
and retains the latest signed receipt using the publisher in
`src/audit-journal.mjs` (see the [platform contract](platform-contract.md)).
The publisher uses mode 0600 on each new receipt; on an appropriately
controlled store, configure writer read access after each publication without
granting write or directory replacement rights. Prefer a dedicated read-only
writer mount or a restricted group/ACL. Keep receipt freshness and backups
under independent operator control; a receipt in the writer's own profile is
not independent. A briefly unreadable receipt fails closed.

Run this non-mutating check **as the actual unprivileged writer**, using
trusted canonical absolute paths and a closed journal snapshot:

```sh
node scripts/audit-operator-preflight.mjs \
  /absolute/path/to/closed-journal.jsonl \
  /absolute/path/to/independent/latest.json \
  /absolute/path/to/trusted-public-key.pem \
  EXPECTED_JOURNAL_ID SIGNER_UID
```

The preflight requires the signer to own the receipt and its directory and
checks the writer's filesystem rights and Ed25519 verification. It accepts a
root- or signer-owned, non-replaceable public key and checks a nonempty signed
prefix in a journal up to 64 MiB. The CLI reports only a fixed PASS or generic
stage and does not change the journal, keys, or receipt.

Only after a pass, set Harness's trusted launch configuration
`OMH_EVIDENCE_AUDIT_CHECKPOINT_STORE` with the canonical receipt path, expected
journal ID and the same verified Ed25519 PEM public key. Check an authorized
evidence read and validate failure without a receipt on an isolated candidate,
not by removing the production receipt.

This is a point-in-time Linux check, not proof of remote/admin separation,
future uptime or permissions, latest-receipt freshness, trusted backups,
production provisioning, or Windows ACL enforcement. If the store is still
unprovisioned, select its independent operator and location before enabling the
feature. Never send production keys, receipt files, or journal data in chat.
