# SQLite provider implementation evidence — 2026-12-01

Scope: host storage component for #35. Runtime activation, intake/lease transport
wiring, consumer migration/cutover, checkpoint/restore integration and IIS remain
separate under #36. No consumer runtime was changed. No LLM was used.

| Observation | Result / retained evidence |
|---|---|
| Unmodified Harness provider conformance | All 20 vendor cases passed |
| Host SQLite tests | 9 additional cases passed, including real process exits before/after commit, separate connections, old receipts/snapshots, source/policy fencing, chunk corruption and index rebuild |
| Combined SQLite run | 29 passed, 0 failed, 0 skipped; `conformance-linux.txt` and `conformance-linux.json` |
| Existing host suite plus initial SQLite tests | 213 passed, 0 failed, 7 explicitly staged-package checks skipped; `host-tests-linux.txt` |
| Staged release checks | 220 host tests passed, 0 failures/skips; all 11 Harness backend cases passed; `staged-package-linux.json` and `staged-host-tests-linux.txt` |
| Capacity | `capacity-linux.json`: 20-source/10-entity/40-claim and 1,000-source/1,000-entity/4,000-claim fixtures, each with one pending source completing atomically |
| Package/runtime | Published Harness 0.16.0, manifest SHA-256 `8100e71b2768ed737e6edeebfa6f268c2da2baf72492ffe1224c02e19a7078c4`; Linux, Node 24.22.3, bundled SQLite 3.54.1 |
| Windows/macOS | Dedicated Node 24 workflow added; observations pending GitHub Actions |

The recorded large exact lookup uses `record_lookup` and measured approximately
0.084 ms in this run. Context returned 2,803 bytes. Initial audit was about 1.76 s,
standalone audit 1.48 s, prepare/validate 1.84 s and publish/revalidate 1.91 s.
Times are synthetic measurements, not service latency guarantees or a comparison
with the JSON provider. RSS is cumulative process peak (211 MiB), not per-fixture
allocation. Database and WAL sizes are recorded separately.

The native provider uses parameterized SQL point reads and keyset pages, not an
exported graph. Full public Harness audit and candidate sealing still enumerate
memory and preserve existing logical capacity limits. Evidence pages are bounded
and chunk hashes verified. No >100 MiB graph, production migration, IIS deployment
or hardware power-loss test is claimed. Process crash tests use abrupt exit from
inside SQL publication and after commit, then reopen and run `integrity_check`.

Reproduce using the commands in [SQLITE_MEMORY_PROVIDER.md](../../SQLITE_MEMORY_PROVIDER.md).
The platform workflow retains separate attempt/capacity reports as artifacts.
