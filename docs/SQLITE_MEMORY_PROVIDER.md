# Optional host SQLite memory provider

Issue #35 adds `lib/sqlite-memory-provider.mjs`, an implementation of the existing
Harness memory-provider contract entirely inside Chelm. It uses public semantics,
validation, retrieval and transfer from an integrity-verified published Harness.
Harness cognitive code, logical record meanings and worker schemas are unchanged.

This is the storage component for Phase B. **Runtime activation, intake/lease
transport wiring, backup/restore integration, migration and cutover are reserved
for #36.** `chelm.runtime.json` still accepts only the existing `json-git`
selection. Changing its provider name is refused. No consumer data is imported,
no database is selected automatically, and a database error never falls back to
JSON. This boundary prevents two canonical stores from serving one runtime.

## Runtime and packaging

SQLite requires **Node.js 24 or newer**, compiled with `node:sqlite`. The existing
JSON minimum remains unchanged. SQLite is imported dynamically only when its
factory is called, with a clear runtime-minimum error on older Node versions.
No SQLite npm package, native addon, Python installation or downloaded binary is
needed by this provider. The ordinary release builder includes the module,
specification and tests in the package integrity inventory automatically.

The binding choice follows the official
[Node SQLite API](https://nodejs.org/docs/latest-v24.x/api/sqlite.html).
Connections use WAL, foreign keys, `synchronous=FULL`, a five-second busy timeout
and disabled extension loading. WAL requires a local disk; a network share is
outside this storage contract. See SQLite's
[isolation](https://sqlite.org/isolation.html) and
[WAL durability](https://sqlite.org/wal.html) documentation. Platform availability
and CI configuration are distinct from observed platform qualification.

## Host integration seam

```js
import {createSqliteMemoryProvider} from './lib/sqlite-memory-provider.mjs';

const host = await createSqliteMemoryProvider({
  database: '/private/authorized-instance/memory.sqlite',
  harness: '/verified/golem-harness',
  instance_id: authorizedInstanceId,
  checkBindings(change) {
    // The host synchronously verifies the exact live source hashes and current
    // policy identity under its source/policy serialization fence. Throw on drift.
    checkLiveSourceAndPolicyBindings(change);
    return true;
  },
});
const provider = host.provider; // Existing assertProvider/createMemory interface.
// Host lifecycle only: initialize an isolated fresh/staged store, reserve a run,
// create an explicit checkpoint, rebuild derived indexes, close the connection.
// These methods are never exposed to agents or loaded from runtime JSON.
```

The host must authorize the absolute database path and serialize source/policy
mutation against `checkBindings`. A callback returning a Promise or anything
other than `true` is refused before commit. Test callbacks returning `true` are
synthetic fixtures, not a production source-freshness claim. A database has one
immutable instance identity; opening it for a different scope or opening an
unknown application/storage format fails closed. Factory hooks are test seams,
not executable configuration. Always close owned connections after use.

`host.initialize({meta,rows,evidence})` accepts explicitly supplied logical state,
verifies evidence hashes and performs a full Harness audit before its transaction
becomes visible. It refuses an initialized database and rolls back failed staging.
It neither discovers nor rewrites an existing runtime. A migration receiver and
origin snapshot aliases are separate #36 work; this API is not a cutover command.

`host.reserve(change, {expires_at})` durably binds the current snapshot, policy,
run, lease and exact pending-source hashes. It refuses another unexpired owner
and already-processed sources. The default lifetime is fifteen minutes; reopening
a connection does not renew it. `host.checkpoint()` explicitly advances the base
for CAS/rebase without copying records. Neither method is an agent operation.

## Physical mapping and authority

| Logical state | Physical representation |
|---|---|
| Snapshot ID, policy identity/content, graph timestamp, parent | Immutable `snapshots` row and monotonic sequence |
| Entities and generic aliases/external identifiers | Versioned `records` body; exact ID and canonical external-ID indexes |
| Claims, provenance, dependencies, corrections and status history | Versioned `records` body; source/entity/dependency references and subject/predicate group indexes |
| Observations, source descriptors and processed-source state | Versioned records; source hash binds immutable evidence |
| Hypotheses, questions, events, run journals and verification | Versioned records with unchanged Harness validation |
| Complete-cycle receipts | Versioned logical receipt plus transactionally written exact-key recovery row |
| Policy artifacts and snapshot metadata | Original artifact bytes/base64 and immutable snapshot metadata |
| Exact source bytes | Content-addressed `evidence` and 64 KiB `evidence_chunks`, each chunk hash-verified on read |
| Lease and expiry | Host-only singleton `reservation`, removed in the complete-cycle transaction |
| Token, adjacency and external-ID matching | Rebuildable `terms`; no independent claims, FTS tokenizer or ranking authority |

All collections use the same provider version 1 / logical version 2 meaning.
Indexed references reproduce the public physical selector exactly, including
attribution, source observations, corrections and dependency links. Generic
aliases use the existing entity aliases semantics; no person-only special case
is introduced. Term normalization uses the Harness tokenizer, including Unicode
normalization. Ranking and semantic dependency closure stay in Harness.

Exact reads issue indexed SQL point queries. Scans bind snapshot, collection,
selector and purpose into opaque cursors and return at most 100 records. SQL
uses keyset continuation, with candidate overrides merged over one bounded page.
Evidence pages read at most two chunks and return at most 65,536 bytes. Ordinary
reads never materialize/export a graph. Full audits, explicit initialization,
index rebuild and portable export deliberately enumerate records. The existing
Harness validator and candidate seal also enumerate snapshots; SQLite does not
remove those shared semantic costs or raise Harness logical capacity limits.

## Snapshots, publication and recovery

Committed records carry inclusive `first_seq` and exclusive `last_seq` bounds.
Changing a record closes its previous version; old versions remain available.
Unchanged records and evidence are shared across snapshots. **Every committed
logical snapshot and receipt is retained indefinitely in storage version 1.**
No automatic pruning/expiry is implemented. Disk growth is intentional; future
retention or compaction must preserve cited snapshots/receipts explicitly.
Retention is independent of WAL checkpointing and SQL read transactions.

Candidates contain only semantic writes over an immutable base. They are private
to the connection, have no open SQL transaction, disappear on abort/close and
must be re-prepared after process loss. Durable state is never inferred from a
draft handle. Other connections continue reading committed snapshots.

Publication recomputes public semantic writes, revalidates the candidate and
checks its logical digest. It then obtains `BEGIN IMMEDIATE`, rechecks the base,
policy, durable lease, expiry, reserved hashes and synchronous live host binding
fence, and writes the new snapshot, all changes, processed-source completion and
receipt together. Lease removal is part of that transaction. Failure rolls back
every write. No model call, inference wait or external asynchronous callback runs
inside publication's SQL transaction. Bootstrap's full audit runs in its isolated
initialization transaction; no agent can use that store before initialization.

A response lost after commit recovers the original receipt and publication
snapshot through `recover({idempotency_key})`, even after subsequent checkpoints.
Matching prepared retries return the same candidate; conflicting intent/digests
are refused. A precommit process exit leaves the original snapshot and lease, so
the same intent can be prepared again. There is no distributed transaction with
Git and no implicit second JSON write. Agent output remains semantic changes.

## Verification

```sh
CHELM_PROVIDER_HARNESS_ROOT=/verified/golem-harness node tools/run-tests.mjs \
  --file tests/conformance/sqlite-memory-provider.test.mjs --label sqlite --report dist/sqlite
node tools/benchmark-sqlite-provider.mjs --harness /verified/golem-harness \
  --output dist/sqlite/capacity.json
```

The optional-provider workflow runs these on Ubuntu, Windows Server 2022 and
macOS with Node 24, retaining test logs, attempt reports, package identity and
capacity output. Node 22 host jobs retain their JSON coverage; native SQLite
cases explicitly skip there. Existing build/install behavior is unchanged.

Linux, Windows Server 2022 and macOS each passed all 29 provider/fault cases and
the small/large capacity fixtures in
[run 46605173871](https://github.com/apenczolgolonabijorbiper/chelm-host/actions/runs/46605173871).
Observed evidence and limits are retained under
[`docs/evidence/sqlite-provider-2026-12-01`](evidence/sqlite-provider-2026-12-01/README.md).
CI unit/provider qualification is not an IIS deployment, consumer migration or
an actual model cognition run.
