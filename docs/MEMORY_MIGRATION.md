# Verified memory migration and recovery

Issue #36 adds an explicit host workflow for JSON/Git ↔ SQLite. It never runs
during install, upgrade, startup, a provider-name edit, or an ordinary agent read.
Node 24+ and an integrity-verified, approved provider Harness are required.
Use a local filesystem with enough space for the source, complete history,
staging destination and retained backups. SQLite WAL on a network share is outside
the supported envelope. No consumer runtime has been migrated by shipping this code.

## Owner procedure

Set `RUNTIME` to the private runtime. Use the same Node executable as the host.
Each command accepts the usual `--input FILE` (or `--input -` for JSON on stdin).
The target document is `{"target":"sqlite"}` or `{"target":"json-git"}`.

```sh
node bin/chelm.mjs memory-migration plan --runtime "$RUNTIME" --input target.json
node bin/chelm.mjs memory-migration start --runtime "$RUNTIME" --input target.json
node bin/chelm.mjs memory-migration status --runtime "$RUNTIME"
node bin/chelm.mjs memory-migration verify --runtime "$RUNTIME"
node bin/chelm.mjs memory-migration activate --runtime "$RUNTIME"
```

`plan` reports source identity, counts, estimated staging/backup space, free bytes,
the JSON envelope and recovery instructions. It refuses incompatible providers,
source audit failures, local drafts, held/expired unresolved leases, assignments,
learning publication, pending host recovery and active adapter/indexer operations.
Commit or preserve intake before starting. Config-2 owners first use the existing
`memory upgrade` workflow to select the JSON/Git provider without rewriting memory.

`start` persists an administrative gate, makes a complete private source-instance
copy including Git history, retains the application reference inventory and host
conversation/task/worker/intake/request state, and captures a standalone SQLite
backup when applicable. It streams the versioned checksummed Harness export into
a separate destination. SQLite imports retain each committed logical snapshot;
JSON history receives separate actual Git commits, with explicit provenance aliases.
All original verification outcomes and receipts are copied verbatim.

The JSON destination must fit the current 64 MiB Git-tree envelope, including a
1 MiB control-file reserve, and all Harness graph/item limits. Preflight audits
and budgets every retained logical snapshot before creating backups or staging.
Its estimated work includes repeated historical records and source bytes.
Oversize histories remain in SQLite until the owner chooses a supported scope. The estimate is conservative and filesystem capacity can still
change; an I/O failure leaves source authority and the durable gate intact.

`verify` checks the stream SHA-256, full Harness semantic audit, exact source-byte
hashes, counts and logical digests for every transferred snapshot. Count equality
alone cannot activate a destination. `activate` repeats verification and source,
host-reference, package and staging freshness checks, fsyncs copied files and
records a durable intent before switching config and authority. The gate remains
closed until both match. CLI commands and the application `execute` API expose
the same reports; migration is an owner operation, not a worker/model permission.

The UI/agent procedure is to stop assigning new work, finish or explicitly abandon
existing work, run preflight, start, inspect the report and activate. During staging,
CLI named-snapshot reads/audits remain available. Worker transports refuse new
operations until the gate is settled. Refresh the application after activation;
worker contracts and semantic change sets remain the same. Never ask an agent to
edit graph files or runtime provider settings to perform a migration.

## Runtime authority and history

`host/memory-migration.json` records progress, errors and cutover intent.
`host/memory-authority.json` binds the active instance/provider and retains snapshot
aliases and previous SQLite archives. Config changes alone cannot choose an empty
or stale store. Retired instances refuse adapter writes. Processes waiting on the
host lock recheck their captured provider before publishing. Use the current host
for all writers; an obsolete binary or a process writing files directly is not a
cooperating writer and must be stopped before migration.

SQLite is the only semantic authority after cutover. The active instance Git
repository continues to hold intake bytes, guidance and the existing lease
protocol; its old JSON graph/ledger files are retained control/history data.
They are never used as fallback memory. The host imports newly committed intake
and guidance, binds claims to SQLite snapshots, and checks live source hashes,
guidance, lease ownership and source/control HEAD synchronously before publication.
Receipt recovery settles an interrupted control-lease release. Learning uses the
same Harness validators with explicit application authorization and SQL publication.
Ordinary exact SQL record reads do not import/export or enumerate semantic memory.
Read-model refresh, validation and lifecycle updates still perform full audits.
Read-model `head` remains the real Git control commit; `snapshot_id` identifies
the canonical logical memory. Cognitive freshness compares logical snapshots.

Named Git snapshots keep their actual Git identities in retained history. Named
SQLite snapshots remain readable from the retained SQLite archive after reversal.
New JSON commits are not labelled as the old SQLite snapshot or an original Git
commit. Receipt fields and prior task/conversation evidence retain their original
meaning; no migration is presented as newly performed cognition or verification.

## Interrupted work and rollback

```sh
node bin/chelm.mjs memory-migration resume --runtime "$RUNTIME"
node bin/chelm.mjs memory-migration recover --runtime "$RUNTIME"
node bin/chelm.mjs memory-migration cancel --runtime "$RUNTIME"
```

Use `resume` before activation intent: the source must still match its recorded
identity. The host rebuilds only this migration's isolated staging destination and
rechecks the complete transfer. Incomplete copies are not accepted as backups.
Use `recover` after interrupted activation: startup refuses ordinary access until
the sealed target is reverified and the recorded config/authority switch completes.
A dead operation from the same machine can be recovered without a ten-minute
delay; live/foreign locks remain refused. Response-loss retries return the same
active migration identity. Inspect the reported phase if the client lost a response.

Before activation, `cancel` reopens the unchanged source and retains staging and
backup files. After activation it is refused. Start a new reverse migration from
current memory, even when no new writes are expected. This verifies current state
and preserves new claims, corrections, learning, receipts and intake. Pointing at
the original stale store is not rollback. No workflow resets memory, reanalyzes
sources, removes backups or prunes retained history automatically.

## Backup and restore

Migration backups are private recovery artifacts, not portable runtime checkpoints.
Keep the reported backup paths and their original configuration and reference
inventory. SQLite backups use `VACUUM INTO` under the drained host lock: the output
is a consistent standalone database containing committed WAL state, history and
receipts. Its reported SHA-256 verifies that artifact. Do not copy only a live
`.sqlite` file: committed pages may still be in `-wal`.

For a complete operational backup, stop the host, workers, indexers and application
writers, settle recovery and release leases, then copy the entire private runtime,
any externally configured instance directory, and every database/retained-history
path named by `memory-authority.json`. Include complete `.git` directories and
host tasks/conversations/intake/remote records. Copy a stopped SQLite database and
its `-wal`/`-shm` files together if present, or use the standalone backup above.
Do not run Git cleanup or discard uncommitted source intake during backup.

Restore the complete stopped backup at its original absolute paths, with the
original filesystem identity/permissions and approved host/Harness packages. Keep
the failed runtime aside. Ensure the old runtime cannot resume concurrently.
Never mix one backup's config/authority with another backup's database or host
records. Before accepting writes, run `memory-migration status`, complete any
reported `recover`, run `memory audit`, and refresh. Compare the stored reference
inventory, snapshot identity and logical verification report. The existing
portable `checkpoint` format does not support a migrated external instance layout;
it refuses such layouts rather than producing an incomplete SQLite backup.

## Qualification

`tests/conformance/memory-migration.test.mjs` exercises bidirectional migration,
post-cutover correction, old citations/receipts, real process exits at import,
verification and activation boundaries, injected disk-full/permission failures,
response loss, stale staging, writer gates and missing-database refusal.
The optional SQLite workflow runs it on Ubuntu, Windows Server 2022 and macOS with
Node 24. Configured jobs are not observed platform evidence; see `ACCEPTANCE.md`
and the retained migration reports for the actual results. Scripted fixtures do
not establish an LLM run or a consumer IIS deployment.
