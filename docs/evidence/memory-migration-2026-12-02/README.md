# Verified memory migration — 2026-12-02

[Local package evidence](local.json) records the exact source tree, approved
Harness manifests, Linux/Node identity, deterministic ZIP and manifest hashes,
231 passing host cases, 11 passing Harness backend cases and 17 downloader cases.
No tests failed or skipped in that packaged build. The ZIP is a local validation
artifact; no release was published.

The host suite includes 30 SQLite provider cases and 10 migration cases:

- JSON → SQLite → JSON with a new correction after SQLite cutover, exact source
  bytes, old receipts, retained SQLite/Git citations and retired-writer refusal.
- Durable writer gate, active indexer-register refusal, cancellation and config
  tampering refusal.
- Activation response loss, process exits at five import/verification/cutover
  boundaries, injected ENOSPC/EACCES, resume and stale-staging refusal.
- Active assignment drain, missing-database refusal and live source/policy fences.
- Authorized cognitive learning, task references and logical freshness.
- Custom guidance paths and kind-selected sections after releasing the lease.
- Standalone online SQLite backup with committed WAL state, history and receipts.

Platform qualification for this exact source commit is retained by
[SQLite workflow 46844029109](https://github.com/apenczolgolonabijorbiper/chelm-host/actions/runs/46844029109).
Ubuntu and Windows Server 2022 completed successfully for that source commit;
macOS remained queued when this record was written. Earlier candidate runs passed Ubuntu/macOS and exposed
a Windows read-only-handle `fsync` refusal. The fix opens copied files with writable
handles, temporarily adjusts only a copied Git object's read-only mode, restores
that mode, and preserves directory synchronization where supported. The first
failed run remains visible at
[46842377946](https://github.com/apenczolgolonabijorbiper/chelm-host/actions/runs/46842377946).

Actual current job results are authoritative; queued/configured workflows are not
observed platform acceptance. Full package, Harness compatibility, Windows/IIS and
reliability workflows remain separate checks on PR #81. This evidence does not
claim an actual LLM trial, consumer IIS deployment, production migration or release.
