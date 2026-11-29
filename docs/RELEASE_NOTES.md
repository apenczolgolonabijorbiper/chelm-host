# Chelm-host 1.5.0 — Node runtime cutover

- Node 22.12+ and Git are the installed runtime dependencies; Python is maintainer tooling.
- Use verified Harness 0.16.0+ public initializer and synchronous index core directly.
- Remove `--python` and the runtime `harness.python` configuration field.
- Retire qualification of older Harness versions; retain feature-based qualification for future releases.
- No graph/evidence rewrite is performed. Stop old Python indexers before cutover.
- Qualify and promote official Harness 0.16.0 with exact archive/manifest hashes;
  normal builds verify the published reference without candidate trust overrides.
- Retain independent Linux feature qualification; platform and IIS checks remain release gates.

# Chelm-host 1.4.1 — Harness 0.15.0 approval and installer preflight

Set the maintained qualification minimum to 0.11.0; omit obsolete older jobs
and reject below-minimum manual candidates before package access.

Retain the current master's packaged HTTPS/IIS ARR acceptance, reference-machine
acceptance collector and MCP diagnostics. Windows PR regression consumes one
Linux-built ZIP in four disjoint Node 24 shards with one complete 600-second
pass per shard and an exact coverage gate. Manual qualification retains three
supported passes and all concurrency/individual-file/MCP/benchmark diagnostics.
PR MCP checks use two repetitions per scenario group; manual dispatch retains
ten and the full load comparison. Supervised test runs report progress without
changing child cleanup or failure handling. Installer migration checks use the
supervised CLI budget and IIS probes wait for static readiness before mutating work.

Approve the official Harness 0.15.0 package after 92 passing qualification cases
against published host 1.4.0, including cognizer routing, file workers, cognition,
providers and cross-package upgrade/checkpoint checks. Retain its exact archive
and manifest identities and keep the build reference at 0.13.0.

Application-owned upgrade scripts must not parse the descriptive
`harness_supported` field or mistake the build-reference provenance hash for the
only allowed runtime. Document delegation to the incoming delivery's `chelm verify`
command with selected-package integrity and feature checks. This release does not
modify an application's external PowerShell upgrade script.

# Chelm-host 1.4.0 — preferred cognizer routing and qualified compatibility

## Preferred cognizer dispatch (#59)

Add optional `cognizer-routing-v1` on runtime configs 2/3, both observation and
cognitive queues, and CLI/stdio/authenticated HTTP worker paths. Bind logical
implementations to configured authenticated principals or actual local OS
account/hostname; negotiate readiness and exact Harness identities. Prefer mode
uses durable bounded work grace and an explicit fallback allowlist; require mode
never falls back. Add local admin preview/apply with revision CAS, scoped worker
diagnostics and status/doctor visibility. Preserve existing owned work and
integration/review across switches, retain uncertain claim/publication reservations
past expiry, and keep policy/clocks in settled checkpoints while clearing readiness.

Absent/disabled policy preserves current clients and dispatch. No Shem/LLM install,
reference promotion, inference or process scheduler is included. Shem must negotiate the published capability before using host-enforced
selection; Shem execution and reference promotion remain separate work. See [accepted configuration and operations](COGNIZER_ROUTING.md)
and [routing SudoLang parity specification](../specifications/COGNIZER_ROUTING.sudo.md).
Published feature-qualified Harness support remains the existing catalog through
0.14.0 with 0.13.0 as reference; this feature does not widen it.

## Contract-qualified Harness compatibility (#61)

Keep Harness 0.13.0 as the deterministic CI reference and approve other releases
by verified package identity and per-feature contracts. Add a separate Ubuntu
qualification workflow, retained reports, explicit promotion and audited drained
runtime upgrades. `verify` exposes selected package and feature status; lease,
provider snapshot and checkpoint bindings retain exact identities. The focused
Windows release dependency policy is unchanged. See
[the tested matrix and operator process](HARNESS_COMPATIBILITY.md).

## Portable local runtime sessions (#45–#48)

- Add versioned complete-runtime checkpoint create/inspect/restore with retained
  Git history, task results/receipts and exact historical citation bytes; settled
  boundaries, safe package/path/hash/Git validation and explicit owner rebinding.
- Add storage-neutral immutable upload, generation/base/session-fenced head CAS,
  durable intake/acknowledgements, same-submission receipt recovery, reset/purge
  inventory and honest pending cleanup of unknown uploads/detached copies.
- Ship agent lifecycle CLI/prompts, a private authenticated HTTP fixture and an
  optional D1/R2 Worker binding/recipe. The deterministic reference remains 0.13.0.

These features are not part of the already-published 1.3.0 package. Checkpoints
require the exact creating host implementation. External model, fresh agent
conversation and live hosted Sites acceptance are tracked separately in
LOCAL_SESSION_ACCEPTANCE.md; implementation/CI fixtures do not certify them.

# Chelm-host 1.3.1 — Windows reliability and migration guidance

Supports **published Harness 0.13.0 exactly** with unchanged archive/manifest pins.
Node 22.12+ / Python 3.12+ / Git remain required. Existing config-2 and config-3
runtimes retain memory, configuration and provider selection. Pause executors,
drain leases/assignments, replace the verified host package, verify and refresh.
No reset or automatic runtime migration is performed.

- VI-024 / #49: bound owned probe process trees, including caller-death cleanup,
  finite stdin EOF and descendant/socket regressions with unrelated-process controls.
- VI-023 / #50: share finite scenario/file/suite deadlines and measured Windows
  scheduling between source and staged-package tests; retain every attempt.
- VI-022 / #51: label MCP phases and nested causes, await idempotent transport
  cleanup, and reconcile actual post-commit response loss through durable receipts.
- VI-018 / #52: report recognized legacy configuration as migration_required with
  runnable preflight commands; installers report read-only runtime readiness
  separately from package installation success. Applying migration remains explicit.

Historical consumer orphan/reset causes and missing VI-023 raw logs remain
unconfirmed. Synthetic regressions and passing vendor Windows repetitions do not
establish those causes or close live HTTPS/client gates #7/#10/#11. See
WINDOWS_RELIABILITY.md, TEST_POLICY.md and ACCEPTANCE.md for observed evidence.
The ZIP excludes node_modules; installers restore locked MCP dependencies.

# Chelm-host 1.3.0 — host-owned memory providers / Harness 0.13.0

Supports **published Harness 0.13.0 exactly**. Both runtime modes use the same
verified ZIP/manifest pins. No unpublished source package is used in CI or runtime.

- Select the JSON/Git provider explicitly through audited config-3 setup without
  changing existing instance bytes or Git HEAD. Config-2 remains available.
- Give local/stdio/authenticated HTTP workers bounded snapshot reads and semantic
  changes through memory-worker v3, with source/policy/lease/CAS fences, atomic
  completion receipts and recovery. Agents do not read or rewrite the graph.
- Derive app views, cognition and portable export through the public provider API.
- Gate publication on the complete platform matrix and config-3 full-IIS plus
  IIS Express semantic processing, cognition, receipts and C# reader recovery.

Pause executors and drain leases/assignments, replace both verified packages,
update configured paths, then verify and refresh before resuming. To opt in to
the provider, run `memory upgrade` in preview first and then with `--apply` on a
settled runtime. It audits/preserves existing knowledge and retains the prior
configuration. Do not manually change provider configuration. No automatic
consumer upgrade, SQLite enablement or migration is performed. JSON whole-store
costs and the 64 MiB reference Git envelope remain; >100 MB is a refusal case.

Observed evidence and limits: `MEMORY_PROVIDER_ACCEPTANCE.md`, CI artifacts and
the linked acceptance PR. Actual Work extraction remains separately labelled
from deterministic conformance and service probes. The ZIP excludes node_modules;
MCP installs restore locked dependencies after installation.

# Chelm-host 1.2.0 — cognitive tasks / Harness 0.12.0

Supports **Harness 0.12.0 exactly**, using the published ZIP and manifest hashes
in compatibility.json. Source checkouts do not substitute for this package.

- Add durable task create/get/list/cancel/continue/learning/evidence APIs alongside
  retrieval-only ask, with immutable local/remote assignments, bounded reads,
  exact grounded result bytes, receipts and retained snapshot citations.
- Keep read-only inference free of canonical memory leases. Publish proposed
  hypotheses only through separately authorized, fresh Harness transactions.
- Add SudoLang prompts and schema-checked CLI/stdio/HTTP MCP tools, task read
  views, finite continuation and honest stale/pending/uncertainty metadata.
- Test cognition against the published package through the production loader;
  remove the source-only engine checkout and skipped cognition suite.
- Qualify the .NET 4 assembly identity in the IIS probe. Verify task completion,
  result/receipt file reading, bounded sharing refusal and refresh recovery after
  closing a deliberately held C# reader.

| Supported harness | Runtime requirements (PKG-14) |
|---|---|
| 0.12.0 | Node 22.12+, Python 3.12+, Git; canonical graph v2, hypotheses v1, vocabulary v2; runtime config v2, worker/remote-worker v2 and cognitive task v1. Existing canonical 1.1.0/0.11.0 instances retain memory and host state: pause workers, settle assignments/drain leases, replace both verified packages, verify and refresh, then reassign work. No reset or migration. |

Chelm 1.2.0 refuses older Harness versions. MCP installations restore locked Node
dependencies; the ZIP excludes node_modules. See COGNITIVE_ACCEPTANCE.md for
observed checks, actual-model evidence and deployment limits. Release publication
and consuming application upgrades remain separate operations.

# Chelm-host 1.1.0 — coordinated harness 0.11.0 release

Supported harness: **0.11.0 exactly**, downloaded from its published release.
CI validates the ZIP checksum and pinned archive/manifest hashes before extracting
it; it no longer reconstructs a harness package from a source checkout.

- Add local-only, default-off operation phases and read-path metrics, run/work
  correlation and nullable executor-reported usage (VP-021).
- Add a read-only rolling 24-hour status summary. Independent-process metric
  shards prevent shared-counter overwrites; retention and saturation are explicit.
- Keep local pure reads lock-free and preserve the existing remote recovery lock.
- Carry submission usage durably; retries retain normalized usage and never
  repeat a committed publication. Timings overlap and must not be summed.
- Define WRK-13 verification pointers, minimum durable completion evidence and
  snapshot identity. Align local/remote instructions and mechanical journals;
  journal verdict text and a self-referential final tree hash are not required.
- Complete the merged observability baseline with validated executor identity
  on remote no-work/refusal paths, exact event shapes, count units and coverage.
- Add scratch-runtime regressions for intake/duplicates/reset, unlogged reads,
  executor ownership, stale locks and log I/O failure isolation.

No runtime migration or harness-engine change. Existing historical log records
are preserved. These source changes do not publish a new release; consumers
resolve vendor reports after upgrading and checking the resulting package.


| Supported harness | Runtime requirements (PKG-14) |
|---|---|
| 0.11.0 | Canonical graph v2, hypotheses v1, vocabulary v2; runtime config v2 and worker contract v2. Existing canonical Chelm 1.0.2/harness 0.10.0 runtimes retain memory and host state. Pause executors, settle assignments/drain leases, replace both verified packages, verify and refresh before resuming. No migration or reset. |

Harness 0.10.0 is no longer accepted by this version: upgrade the pair together.
Telemetry stays private under host/ and defaults off. Read totals cover retained
process shards (seven-day inactive retention; 10,000-shard cap), not unbounded
lifetime counts; status aggregates persisted shards and never repairs/writes them.
The ZIP stays thin: no node_modules, with locked dependency restoration for remote
MCP during installation. No consuming app or live runtime is upgraded by release.

# Chelm-host 1.0.2 — pending-issue acceptance follow-up

- Enforce the 64 MiB committed-tree limit on logical bytes, including duplicate
  Git objects; allow bounded Git framing at the exact limit.
- Recover committed app read views before clearing the durable publication
  marker, including when the service dies after Git CAS.
- Refuse reversed or duplicate managed AGENTS markers before installer mutation.
- Add process restart/CAS recovery, Unicode upload, stale integration, successful
  MCP lifecycle, parity and installer-upgrade conformance coverage.
- Map every declared requirement and retire obsolete mailbox acceptance scope.
- Ship host capacity and read-only remote deployment probes, platform capacity
  reporting and explicit live/reference-machine acceptance procedures.

This follow-up keeps public contracts and exact harness 0.10.0 compatibility.
Live IIS proxy, selected agent/provider and consuming application acceptance
remain external; deterministic fixtures do not establish inference performance.

# Chelm-host 1.0.1

Thin ZIP: node_modules is replaced by package.json/package-lock.json. Installation
and upgrade restore locked production dependencies with npm ci --omit=dev
--ignore-scripts before activation; restoration failure retains the previous package.
Use --skip-dependencies for offline/local-only installations, and
integration/install-dependencies.mjs for later remote MCP setup or --force repair.
Remote entry points explain the setup command when dependencies are missing.

Harness support remains **0.10.0 exactly**, with canonical graph v2/hypotheses v1/
vocabulary v2, runtime configuration v2 and worker v2. No runtime migration is
needed from Chelm-host 1.0.0. npm/registry access or a populated cache is now needed
for remote dependencies; local CLI/stdio operations need only Node/Python/Git.
The published 1.0.0 ZIP is unchanged. See README.md for integrity and offline details.

# Chelm-host 1.0.0

Replace shared-folder delegation with owner-hosted remote MCP workers. Remote agents
request work, read immutable snapshots, run their own inference and upload candidates.
Chelm validates, integrates concurrent candidates with the native harness merge and
publishes atomically. Assignment IDs and receipts survive reconnects/restarts.

- HTTPS Streamable HTTP MCP service, worker-token and external OAuth/JWT authorization,
  runtime allowlists, bounded text uploads and server-calculated hashes/offsets.
- Concurrent disjoint analysis, remote integration work units, local worker coordination,
  cancellation/pruning and explicit cutover/archive of old delegation state.
- Server/IIS/client configuration guide, stdio bridge and SudoLang one-cycle/loop/integration
  prompts. External-process runner passes prompts to an operator-configured agent CLI.
- VI-016: explicit intake chunks enforce max_chars/oversize; refusal preflights all groups.
- Exact harness **0.10.0** support: purpose-guidance-v2, purpose-only run snapshots and
  transactional application profile/purpose source installation.

Breaking changes: worker contract v2 and runtime configuration schema 2; offer/take/
return/adopt shared-folder delegation removed. App and read-model contracts remain v1,
including an empty historical delegations view. Run migrate preflight then explicit
apply; settle or explicitly cancel old offers and drain processing leases first.
Canonical graph v2/hypotheses v1/vocabulary v2 memory is retained, with no reset or
harness schema migration. Older unsupported instance formats still require a fresh
instance and original-source import. No consuming application is upgraded automatically.

Network support adds locked Node runtime dependencies, included in release ZIPs.
Source builders must run npm ci --ignore-scripts. Inference, private credentials,
background agent permissions and the chosen CLI/provider remain worker responsibilities.
See docs/ACCEPTANCE.md for observed checks and outstanding external validation.

# Chelm-host 0.2.0 — 2026-11-21

Implements consumer alignment VF-1 through VF-7. Supported harness versions:
**0.9.1 only** (`harness_supported: =0.9.1`).

| Supported harness | Runtime requirements (PKG-14) |
|---|---|
| 0.9.1 | Canonical graph v2, hypotheses v1, vocabulary v2. Existing canonical runtimes created under harness 0.7.0/0.8.x/0.9.x retain memory and host state: pause executors, cancel outstanding offers, replace both vendor packages, update harness.root if needed, verify and refresh. No memory migration or reset. Historical layouts/graph v1 require a fresh runtime and original-source import. |

0.2.0 does not run with harness 0.7.0: upgrade the installed harness before using
this host. Chelm-host 0.1.0 remains the old release for harness 0.7.0. Old delegation
packages are bound to their original harness release hash and must be completed
before upgrade or cancelled and offered again. Runtime config remains schema 1;
new optional fields do not require host-state conversion.

- Git backend re-derived from the 0.9.1 reference: cached tree metadata, batched
  index updates/recovery checks and safe optional operation timings, retaining
  Chelm source selectors, policy identity, strict output scope and recovery.
- Moved-head integration uses harness memory-tool merge and advertises
  harness-merge; flagged summaries return an integration work unit for review.
- Adoption supports explicit subject/store mappings and the consumer jobs wrapper;
  generic filenames cannot silently become subjects.
- Byte-exact mirrored profile installation, per-file comparison/status and an
  optional expected-profile drift guard on worker next.
- Installer can defer all agent integration, preserve agent files untouched and
  resolve repository-relative runtime hints independently of the MCP client cwd.
- Windows atomic rename retries are bounded; reader sharing guidance is published.
- Static synthetic parity fixture, NFR-4 benchmark evidence, actual full IIS
  app-pool identity probe in Windows Server 2022 CI, and documented host ownership/
  adoption-recovery state. ZIP, checksum and platform evidence accompany release.

The supplied consumer Windows 0.1.0 result was **27/27 in 11.9 minutes on harness
0.7.0**, exceeding the TST-9 target. See ACCEPTANCE.md for the qualification of
that result, the current CI evidence and remaining machine-specific checks.

---

# Chelm-host 0.1.0 — 2026-11-21

First implementation of design draft 0.2, with app/worker/read-model/runtime/
delegation contracts at version 1. Supports golem14-harness **0.7.0 exactly**.
Existing canonical 0.7.0 instances can be adopted in place; no memory migration is
performed. Historical layouts, graph schema 1 and other harness versions are
refused. Start a fresh instance and import original sources when incompatible.

- Dependency-free JSON CLI and nine stdio MCP worker tools.
- Canonical runtime initialization/adoption, explicit profile changes, verification,
  archives, guarded sandbox reset and administration statistics.
- Atomic intake, content keys, producer receipts, line chunking and observation
  indexing through the harness. Conversation and question-answer records, request
  proposals and explicit approval transitions, source-only export/import.
- Published committed read views, warning/capacity snapshots, context retrieval,
  inspections and safe item/journal/observation lookup.
- Transactional Git backend with source selectors, age gates, owned leases,
  candidate capture, guidance identity, committed-policy checks and CAS recovery.
- Shared-folder offer/take/return/adopt with full-memory bundles, reservations,
  participant checks, hash verification, local validation, fast-forward and keyed
  merge. Conflicting Markdown summaries produce an explicit integration work unit.
- Integrity-checked installer, schemas, contract documentation, deterministic ZIP
  and checksum, cross-platform CI and automatic release after validation.

The backend and profile snapshot implementation derive from the Apache-2.0 harness
reference implementation; see NOTICE. Harness validation, indexing, retrieval and
statistics are external CLI calls; vendor directories are never modified.

See ACCEPTANCE.md for verification scope and known limitations. Identity crosswalk,
model clients, background scheduling and UI are outside this release.
