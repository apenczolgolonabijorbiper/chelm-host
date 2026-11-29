# Node runtime cutover

Chelm 1.5.0 uses Node 22.12+ and Git for installation and runtime work. Python
remains maintainer build/test/qualification tooling. The host verifies the entire
Harness before importing its public initializer and synchronous index core.
It does not spawn another interpreter for either operation. Existing evidence,
source identities and memory formats are preserved. Timings still include the
indexer phase. Runtime configuration no longer accepts `harness.python` or
`--python`; stop workers and old Python indexers, remove that configuration field,
replace the verified pair and verify/refresh before resuming.

Harness 0.16.0 is the new minimum. Older releases and installations are outside
this cutover's supported scope. Future Node releases still require explicit
feature qualification and exact archive/manifest identity approval, rather than
an exact version pin in application code.

## Published reference

The official Harness 0.16.0 archive is the deterministic build and provider
reference. Its archive and manifest hashes are pinned in all three compatibility
files, with retained [independent qualification](evidence/harness-0.16.0/0.16.0.json).
Normal CI downloads and verifies those published bytes without a candidate
override. Linux/macOS build checks and Windows package acceptance remain release
gates; local Linux qualification alone does not establish Windows or IIS results.

## Future coordinated validation and release

A future coordinated cutover can use a `pending_reference` bound to an exact
Harness PR commit. It is not a production approval. Ordinary host release builds
fail until the official reference is qualified and promoted.

For PR CI, `prepare-ci-harness.py` clones only that pinned source commit, runs its
full packaged builder, verifies/extracts the resulting archive, and records its
source/archive/manifest identities. With `CHELM_VALIDATE_CANDIDATE=1`, it writes
synthetic trust entries only in the explicitly disposable CI checkout. It marks
both compatibility and every built host archive `validation_only`. Application
configuration has no candidate override. Run this path only in a disposable
checkout: it intentionally changes the three compatibility files there.
All existing Linux/macOS/Windows package tests then exercise that candidate pair.
Windows verifies and reuses the Linux-built candidate and identity report, without
repeating the complete Harness build there.
The release job rejects candidate-validation archives before publication.

Release order:

1. Merge/release the new Harness version after its platform checks pass.
2. Qualify its official archive using the existing isolated qualification tool,
   retain/promote the actual evidence and make its verified identity the reference
   in all three compatibility files. Remove `pending_reference` and any temporary
   `validation_only` marker. Do not copy a synthetic CI approval into production.
3. Run the normal host packaged builder and platform checks with the official ZIP.
   Only then merge/release the host.

The paired Linux baseline is retained in Harness `docs/NODE_RUNTIME.md`. Embedded
indexing is faster in that measurement; standalone Node startup may be slower for
small inputs. These are operation measurements, not whole-cycle or Windows claims.
