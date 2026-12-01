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
| Linux / Windows Server 2022 / macOS | [Run 46605173871](https://github.com/apenczolgolonabijorbiper/chelm-host/actions/runs/46605173871) passed all 29 cases plus both capacity fixtures on each platform; `qualification-linux.json`, `qualification-windows.json`, `qualification-macos.json` |

Platform observations use commit `bbead608890fc7b85d5f717e5d84de5c8cde4e96`.
The first Windows run passed all 20 vendor cases but failed test teardown because
an auxiliary connection outlived its temporary directory. Explicitly closing that
handle before directory removal fixed the test; the observed run above includes
the fix and has no failures or skips. This is separate from SQL crash recovery.

The separate Harness compatibility planner initially failed on an unauthenticated
GitHub metadata API rate limit. CI now supplies its existing read token only to
the exact Harness release-listing endpoint; authenticated metadata redirects are
refused, and asset downloads/other hosts receive no token. An observed expired
signed release redirect (HTTP 618) retries once using a fresh unsigned GitHub
asset URL; mandatory pinned package hashes remain unchanged. Other HTTP errors
are propagated. All 17 downloader/planner tests passed locally after these CI
repairs, including scoped authentication and bounded expired-redirect recovery.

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
