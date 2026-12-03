// Host-owned storage. Harness public modules remain the sole semantic authority.
// This module is deliberately lazy: JSON installations never import node:sqlite.
import {randomUUID, createHash} from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
import {verifyHarness} from './harness.mjs';

const CHUNK = 65536;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const parse = row => row ? JSON.parse(row.body) : null;
const json = JSON.stringify;
const requireValue = (ok, message) => { if (!ok) throw Error(message); };

/** Host-only factory, never an agent tool or executable runtime configuration.
 * One database belongs to exactly one authorized instance. checkBindings is a
 * synchronous host fence for live source/policy bytes, called under the SQL lock.
 * Initialization/activation of consumer runtimes belongs to migration #36.
 */
export async function createSqliteMemoryProvider({database, harness, instance_id,
  now = () => Date.now(), checkBindings, hooks = {}} = {}) {
  requireValue(Number(process.versions.node.split('.')[0]) >= 24, 'SQLite memory requires Node.js 24 or newer');
  requireValue(typeof instance_id === 'string' && instance_id.trim(), 'Explicit instance scope required');
  requireValue(typeof database === 'string' && path.isAbsolute(database), 'Absolute host database path required');
  requireValue(typeof checkBindings === 'function', 'Synchronous host source/policy binding fence required');
  verifyHarness({harness:{root:harness}, memory:{}});
  const load = p => import(pathToFileURL(path.join(harness, p)).href);
  const [contract, semantics, validation, {DatabaseSync}] = await Promise.all([
    load('server/memory-contract.mjs'), load('server/provider-memory.mjs'),
    load('server/provider-validation.mjs'), import('node:sqlite')]);
  const {collections, memoryContract, digest, fields, tokens, matches, checkPage, changeIdentity} = contract;
  // Database files are private host state, outside the installed package and Git.
  // The host chooses/authorizes the directory; paths never come from selectors.
  fs.mkdirSync(path.dirname(database), {recursive:true, mode:0o700});
  requireValue(!fs.existsSync(database) || !fs.lstatSync(database).isSymbolicLink(), 'Database symlink refused');
  const db = new DatabaseSync(database, {timeout:5000, allowExtension:false});
  const drafts = new Map(), cursors = new Map();
  let closed = false;
  const get = (sql, ...args) => db.prepare(sql).get(...args);
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  const transaction = fn => {
    db.exec('BEGIN IMMEDIATE');
    try {const value=fn(); requireValue(!value?.then, 'SQL transaction callback must be synchronous'); db.exec('COMMIT'); return value;}
    catch(e) {db.exec('ROLLBACK'); throw e;}
  };
  try {
    const version=get('PRAGMA user_version').user_version;
    const identity=get('PRAGMA application_id').application_id;
    const empty=!get("SELECT 1 FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' LIMIT 1");
    requireValue(identity===0x43484d31&&version===1 || identity===0&&version===0&&empty,
      'Unsupported SQLite memory database identity/storage version');
    db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;');
    transaction(() => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT;
        CREATE TABLE IF NOT EXISTS snapshots (seq INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE,
          meta TEXT NOT NULL, parent TEXT REFERENCES snapshots(id)) STRICT;
        CREATE TABLE IF NOT EXISTS records (version INTEGER PRIMARY KEY, collection TEXT NOT NULL,
          id TEXT NOT NULL, first_seq INTEGER NOT NULL REFERENCES snapshots(seq), last_seq INTEGER,
          subject TEXT, predicate TEXT, body TEXT NOT NULL,
          UNIQUE(collection,id,first_seq)) STRICT;
        CREATE UNIQUE INDEX IF NOT EXISTS current_record ON records(collection,id) WHERE last_seq IS NULL;
        CREATE INDEX IF NOT EXISTS record_lookup ON records(collection,id,first_seq,last_seq);
        CREATE INDEX IF NOT EXISTS record_group ON records(collection,subject,predicate,id,first_seq,last_seq);
        CREATE TABLE IF NOT EXISTS terms (version INTEGER NOT NULL REFERENCES records(version),
          kind TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY(kind,value,version)) WITHOUT ROWID, STRICT;
        CREATE TABLE IF NOT EXISTS evidence (hash TEXT PRIMARY KEY, size INTEGER NOT NULL) STRICT;
        CREATE TABLE IF NOT EXISTS evidence_chunks (hash TEXT NOT NULL REFERENCES evidence(hash),
          ordinal INTEGER NOT NULL, bytes BLOB NOT NULL, sha256 TEXT NOT NULL,
          PRIMARY KEY(hash,ordinal)) WITHOUT ROWID, STRICT;
        CREATE TABLE IF NOT EXISTS receipts (id TEXT PRIMARY KEY, snapshot TEXT NOT NULL REFERENCES snapshots(id),
          body TEXT NOT NULL) STRICT;
        CREATE TABLE IF NOT EXISTS snapshot_aliases (origin TEXT PRIMARY KEY, target TEXT NOT NULL REFERENCES snapshots(id)) STRICT;
        CREATE TABLE IF NOT EXISTS reservation (singleton INTEGER PRIMARY KEY CHECK(singleton=1), body TEXT NOT NULL) STRICT;
        PRAGMA user_version=1;
        PRAGMA application_id=0x43484d31;
      `);
      const owner=get("SELECT value FROM settings WHERE key='instance_id'");
      requireValue(!owner || owner.value===instance_id, 'Database belongs to another instance');
      run("INSERT OR IGNORE INTO settings VALUES ('instance_id',?)", instance_id);
    });
  } catch(e) {db.close(); throw e;}
  function latest() {
    const row=get('SELECT * FROM snapshots ORDER BY seq DESC LIMIT 1');
    requireValue(row, 'SQLite memory is not initialized'); return row;
  }
  function state(snapshot) {
    requireValue(!closed, 'Provider closed');
    const draft=drafts.get(snapshot);
    if(draft) return {seq:draft.base.seq, meta:draft.meta, draft};
    const row=snapshot?get('SELECT * FROM snapshots WHERE id=COALESCE((SELECT target FROM snapshot_aliases WHERE origin=?),?)',snapshot,snapshot):latest();
    requireValue(row, 'Snapshot expired or unavailable'); return {seq:row.seq,meta:JSON.parse(row.meta)};
  }
  function collection(c) {requireValue(collections.includes(c), 'Unknown collection');}
  function recordAt(seq,c,id) {
    return parse(get('SELECT body FROM records WHERE collection=? AND id=? AND first_seq<=? AND (last_seq IS NULL OR last_seq>?)',c,id,seq,seq));
  }
  function put(seq,c,record) {
    collection(c); requireValue(typeof record?.id==='string' && record.id.length, 'Record ID required');
    run('UPDATE records SET last_seq=? WHERE collection=? AND id=? AND last_seq IS NULL',seq,c,record.id);
    const result=run('INSERT INTO records(collection,id,first_seq,subject,predicate,body) VALUES (?,?,?,?,?,?)',
      c,record.id,seq,record.subject_id??null,record.predicate??null,json(record));
    indexRecord(Number(result.lastInsertRowid),record);
  }
  function indexRecord(version,record) {
    const refs=[record.subject_id,record.attributed_to_id,record.object?.entity_id,...(record.source_ids??[]),
      ...(record.sources??[]).map(s=>s.observation_id),...(record.supersedes??[]),...(record.depends_on??[])].filter(x=>x!==undefined);
    const text=[record.id,record.label,...(record.aliases??[]),...(record.external_ids??[]).map(x=>x.value),
      record.kind,record.predicate,record.object?.value,...(record.sources??[]).map(s=>s.quote)].filter(x=>x!==undefined).join(' ');
    for(const [kind,values] of [['ref',refs],['external',(record.external_ids??[]).map(contract.canonical)],['token',tokens(text)]])
      for(const value of new Set(values))run('INSERT INTO terms VALUES (?,?,?)',version,kind,value);
  }
  function putEvidence(raw, expected) {
    raw=Buffer.from(raw); const hash=sha(raw); requireValue(hash===expected, 'Evidence hash mismatch');
    if(get('SELECT hash FROM evidence WHERE hash=?',hash))return;
    run('INSERT INTO evidence VALUES (?,?)',hash,raw.length);
    for(let i=0;i<raw.length;i+=CHUNK){const bytes=raw.subarray(i,i+CHUNK);run('INSERT INTO evidence_chunks VALUES (?,?,?,?)',hash,i/CHUNK,bytes,sha(bytes));}
  }
  function insertSnapshot(meta,parent=null) {
    const result=run('INSERT INTO snapshots(id,meta,parent) VALUES (?,?,?)',meta.snapshot_id,json(meta),parent);
    return Number(result.lastInsertRowid);
  }
  // No FTS tokenizer/ranking substitution: these indexes encode the exact
  // Harness NFKD/token, identity, adjacency and correction-group predicates.
  function select(seq,c,selector,after,limit,excluded=[]) {
    fields(selector,['ids','refs','group','external','tokens'],'selector');
    const where=['r.collection=?','r.first_seq<=?','(r.last_seq IS NULL OR r.last_seq>?)'],params=[c,seq,seq];
    if(after!==null){where.push('r.id>?');params.push(after);}
    if(excluded.length){where.push('r.id NOT IN (SELECT value FROM json_each(?))');params.push(json(excluded));}
    if(selector.ids){requireValue(Array.isArray(selector.ids)&&selector.ids.every(x=>typeof x==='string'),'Invalid IDs');where.push('r.id IN (SELECT value FROM json_each(?))');params.push(json(selector.ids));}
    for(const [key,kind] of [['refs','ref'],['tokens','token']])if(selector[key]){
      requireValue(Array.isArray(selector[key])&&selector[key].every(x=>typeof x==='string'),'Invalid '+key);
      where.push('r.version IN (SELECT version FROM terms WHERE kind=? AND value IN (SELECT value FROM json_each(?)))');params.push(kind,json(selector[key]));
    }
    if(selector.external){where.push('r.version IN (SELECT version FROM terms WHERE kind=? AND value=?)');params.push('external',contract.canonical(selector.external));}
    if(selector.group){requireValue(typeof selector.group.subject_id==='string'&&typeof selector.group.predicate==='string','Invalid group');where.push('r.subject=? AND r.predicate=?');params.push(selector.group.subject_id,selector.group.predicate);}
    return all(`SELECT r.body FROM records r WHERE ${where.join(' AND ')} ORDER BY r.id LIMIT ?`,...params,limit).map(parse);
  }
  const provider={
    describe:()=>({...memoryContract,implementation:'chelm-sqlite',physical_format:'sqlite-v1',retention:'all committed logical snapshots; no automatic pruning'}),
    async open({snapshot}={}) {return structuredClone(state(snapshot).meta);},
    async read({snapshot,collection:c,id}) {
      requireValue(snapshot,'Snapshot required');collection(c);const s=state(snapshot);
      const record=s.draft?.writes.find(w=>w.collection===c&&w.id===id)?.record??recordAt(s.seq,c,id);
      return record?{status:'found',record:structuredClone(record)}:{status:'unknown'};
    },
    async counts({snapshot}) {
      requireValue(snapshot,'Snapshot required');const s=state(snapshot),counts=Object.fromEntries(collections.map(c=>[c,0]));
      for(const row of all('SELECT collection,count(*) AS n FROM records WHERE first_seq<=? AND (last_seq IS NULL OR last_seq>?) GROUP BY collection',s.seq,s.seq))counts[row.collection]=row.n;
      for(const w of s.draft?.writes??[])if(!recordAt(s.seq,w.collection,w.id))counts[w.collection]++;
      return counts;
    },
    async scan({snapshot,collection:c,selector={},purpose='audit',limit=100,cursor=null}) {
      requireValue(snapshot,'Snapshot required');collection(c);checkPage({limit,cursor});const s=state(snapshot);
      const bound=digest({snapshot,collection:c,selector,purpose}),prior=cursor?cursors.get(cursor):null;
      requireValue(!cursor||prior?.bound===bound,'Cursor scope expired or mismatched');
      const after=prior?.after??null,writes=(s.draft?.writes??[]).filter(w=>w.collection===c);
      const rows=select(s.seq,c,selector,after,limit+1,writes.map(w=>w.id));
      for(const w of writes)if((after===null||w.id>after)&&matches(w.record,selector))rows.push(structuredClone(w.record));
      rows.sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
      const items=rows.slice(0,limit);let next_cursor=null;
      if(rows.length>limit){next_cursor=randomUUID();cursors.set(next_cursor,{bound,after:items.at(-1).id});}
      if(cursors.size>10000)cursors.delete(cursors.keys().next().value);
      return {items,next_cursor};
    },
    async evidence({snapshot,id,offset=0,max_bytes=CHUNK}) {
      requireValue(snapshot,'Snapshot required');
      requireValue(Number.isSafeInteger(offset)&&offset>=0&&Number.isInteger(max_bytes)&&max_bytes>0&&max_bytes<=CHUNK,'Invalid evidence range');
      const observation=(await provider.read({snapshot,collection:'observations',id})).record;
      if(!observation)return {status:'unknown'};
      const entry=get('SELECT size FROM evidence WHERE hash=?',observation.sha256);if(!entry)return {status:'unavailable'};
      requireValue(offset<=entry.size,'Invalid evidence offset');
      const end=Math.min(entry.size,offset+max_bytes),parts=[];
      for(let i=Math.floor(offset/CHUNK);i*CHUNK<end;i++){
        const row=get('SELECT bytes,sha256 FROM evidence_chunks WHERE hash=? AND ordinal=?',observation.sha256,i);
        requireValue(row&&sha(row.bytes)===row.sha256,'Evidence unavailable or corrupt');
        parts.push(Buffer.from(row.bytes).subarray(Math.max(0,offset-i*CHUNK),Math.min(CHUNK,end-i*CHUNK)));
      }
      return {status:'found',base64:Buffer.concat(parts).toString('base64'),total_bytes:entry.size};
    },
    async prepare({change,writes,change_digest}) {
      requireValue(changeIdentity(change)===change_digest&&digest(writes)===digest(await semantics.semanticWrites(provider,change)),'Untrusted candidate writes');
      const receipt=await provider.recover({idempotency_key:change.idempotency_key});
      if(receipt){requireValue(receipt.change_digest===change_digest,'Idempotency key conflict');throw Error('Already published; recover the durable receipt');}
      for(const [id,d]of drafts)if(d.change.idempotency_key===change.idempotency_key){requireValue(d.change_digest===change_digest,'Idempotency key conflict');return {candidate_id:id,snapshot_id:id};}
      const base=state(change.base_snapshot);requireValue(!base.draft,'Committed base snapshot required');
      const id='sqlite-draft:'+randomUUID(),d={base,meta:{...structuredClone(base.meta),snapshot_id:id,updated_at:change.at},
        change:structuredClone(change),writes:structuredClone(writes),change_digest};
      drafts.set(id,d);return {candidate_id:id,snapshot_id:id};
    },
    async publish({candidate_id,change_digest,candidate_digest}) {
      const d=drafts.get(candidate_id);requireValue(d,'Candidate expired; recover by idempotency key');
      const c=d.change,prior=await provider.recover({idempotency_key:c.idempotency_key});
      if(prior){requireValue(prior.change_digest===change_digest&&prior.candidate_digest===candidate_digest,'Idempotency key conflict');return prior;}
      requireValue(change_digest===d.change_digest&&changeIdentity(c)===change_digest,'Candidate intent changed');
      requireValue(digest(await semantics.semanticWrites(provider,c))===digest(d.writes),'Candidate semantic writes changed');
      const errors=await validation.validateCandidate(provider,candidate_id,{change:c,writes:d.writes});
      requireValue(!errors.length,'Candidate invalid: '+errors.join('\n'));
      requireValue(await validation.snapshotDigest(provider,candidate_id)===candidate_digest,'Candidate changed after validation');
      // Validation is complete before obtaining the SQL write lock. No await,
      // inference or SQL transaction spans agent reasoning or external work.
      const receipt=transaction(()=>{
        const committed=parse(get('SELECT body FROM receipts WHERE id=?',c.idempotency_key));
        if(committed){requireValue(committed.change_digest===change_digest&&committed.candidate_digest===candidate_digest,'Idempotency key conflict');return committed;}
        const current=latest(),meta=JSON.parse(current.meta),lease=parse(get('SELECT body FROM reservation WHERE singleton=1'));
        requireValue(current.id===c.base_snapshot,'Base snapshot changed');
        requireValue(meta.policy_id===c.policy_id,'Policy changed');
        requireValue(lease&&lease.run_id===c.run_id&&lease.lease_id===c.lease_id&&lease.expires_at>now(),'Unowned or expired write lease');
        requireValue(digest(lease.sources)===digest(c.sources),'Source reservation changed');
        for(const s of c.sources)requireValue(recordAt(current.seq,'observations',s.id)?.sha256===s.sha256,'Source changed');
        const checked=checkBindings(structuredClone(c));
        requireValue(checked===true,'Source/policy binding fence must return true synchronously');
        const id='sqlite:'+randomUUID(),seq=insertSnapshot({...d.meta,snapshot_id:id},current.id);
        const result={id:c.idempotency_key,provider_version:1,run_id:c.run_id,attempt_id:c.attempt_id,
          base_snapshot:c.base_snapshot,policy_id:c.policy_id,change_digest,candidate_digest,
          published_at:new Date(now()).toISOString(),verification_id:c.attempt_id,snapshot_id:id};
        for(const w of d.writes)put(seq,w.collection,w.record);
        put(seq,'receipts',result);run('INSERT INTO receipts VALUES (?,?,?)',result.id,id,json(result));
        run('DELETE FROM reservation WHERE singleton=1');
        hooks.beforeCommit?.({snapshot_id:id}); // factory-only fault seam
        return result;
      });
      hooks.afterCommit?.(structuredClone(receipt));return receipt;
    },
    async abort({candidate_id}) {drafts.delete(candidate_id);return {status:'aborted'};},
    async recover({idempotency_key}) {return parse(get('SELECT body FROM receipts WHERE id=?',idempotency_key));},
  };
  // Trusted host lifecycle. Not part of assertProvider or the worker tool schema.
  const host={provider,
    async initialize(initial) {
      requireValue(!get('SELECT 1 FROM snapshots LIMIT 1'),'SQLite memory already initialized');
      requireValue(initial?.meta?.instance_id===instance_id&&initial.meta.logical_version===2,'Initial instance/logical identity mismatch');
      const id='sqlite:'+randomUUID(),meta={...structuredClone(initial.meta),snapshot_id:id};
      // A private connection validates the complete staged initial state before
      // making it visible to another process. Failed staging rolls back fully.
      db.exec('BEGIN IMMEDIATE');
      try {
        requireValue(!get('SELECT 1 FROM snapshots LIMIT 1'),'SQLite memory already initialized');
        const seq=insertSnapshot(meta);
        for(const c of collections)for(const r of initial.rows[c]??[])put(seq,c,r);
        for(const o of initial.rows.observations??[]) {
          const bytes=initial.evidence.get(o.id);requireValue(bytes!==undefined,'Initial evidence missing: '+o.id);putEvidence(bytes,o.sha256);
        }
        for(const r of initial.rows.receipts??[])run('INSERT INTO receipts VALUES (?,?,?)',r.id,id,json(r));
        const errors=await validation.validateSnapshot(provider,id);
        requireValue(!errors.length,'Invalid initial SQLite memory: '+errors.join('\n'));
        db.exec('COMMIT');return structuredClone(meta);
      }catch(e){db.exec('ROLLBACK');throw e;}
    },
    hasSnapshot(id) {return !!get('SELECT 1 FROM snapshots WHERE id=?',id);},
    snapshots() {return all('SELECT id FROM snapshots ORDER BY seq').map(r=>r.id);},
    aliases() {return all('SELECT origin,target FROM snapshot_aliases');},
    backup(destination) {
      requireValue(path.isAbsolute(destination)&&!fs.existsSync(destination),'Backup requires a new absolute destination');
      db.prepare('VACUUM INTO ?').run(destination);
      return {database:destination,sha256:sha(fs.readFileSync(destination))};
    },
    lease() {return parse(get('SELECT body FROM reservation WHERE singleton=1'));},
    release(run_id) {return transaction(()=>{const l=host.lease();requireValue(!l||l.run_id===run_id,'Lease belongs to another run');run('DELETE FROM reservation WHERE singleton=1');});},
    // Trusted host imports and intake/guidance/learning updates. The expected
    // head and synchronous fence are rechecked under the same SQL transaction.
    async replace(initial,{expected,origin,check=()=>true}={}) {
      requireValue(initial.meta.instance_id===instance_id&&initial.meta.logical_version===2,'Import identity mismatch');
      db.exec('BEGIN IMMEDIATE');
      try {
        const current=get('SELECT * FROM snapshots ORDER BY seq DESC LIMIT 1');
        requireValue((current?.id??null)===(expected??null),'Host snapshot changed');
        if(origin){const prior=get('SELECT target FROM snapshot_aliases WHERE origin=?',origin);if(prior){db.exec('ROLLBACK');return state(prior.target).meta;}}
        const id='sqlite:'+randomUUID(),meta={...structuredClone(initial.meta),snapshot_id:id},seq=insertSnapshot(meta,current?.id??null);
        run('UPDATE records SET last_seq=? WHERE last_seq IS NULL',seq);
        for(const c of collections)for(const r of initial.rows[c]??[])put(seq,c,r);
        for(const o of initial.rows.observations??[])putEvidence(initial.evidence.get(o.id),o.sha256);
        for(const r of initial.rows.receipts??[])run('INSERT OR IGNORE INTO receipts VALUES (?,?,?)',r.id,id,json(r));
        const errors=await validation.validateSnapshot(provider,id);
        requireValue(!errors.length,'Invalid host snapshot: '+errors.join('\n'));
        requireValue(check()===true,'Host binding fence refused');
        if(origin)run('INSERT INTO snapshot_aliases VALUES (?,?)',origin,id);
        db.exec('COMMIT');return meta;
      }catch(e){db.exec('ROLLBACK');throw e;}
    },
    reserve(change,{expires_at=now()+900000}={}) {
      changeIdentity(change);requireValue(Number.isFinite(expires_at)&&expires_at>now(),'Invalid lease expiry');
      requireValue(change.run_id===change.lease_id,'Lease/run identity mismatch');
      return transaction(()=>{
        const current=latest(),meta=JSON.parse(current.meta),old=parse(get('SELECT body FROM reservation WHERE singleton=1'));
        requireValue(current.id===change.base_snapshot,'Base snapshot changed');requireValue(meta.policy_id===change.policy_id,'Policy changed');
        requireValue(!old||old.expires_at<=now()||old.run_id===change.run_id&&digest(old.sources)===digest(change.sources),'An unexpired processing lease is held');
        for(const s of change.sources){requireValue(recordAt(current.seq,'observations',s.id)?.sha256===s.sha256,'Source changed');requireValue(!recordAt(current.seq,'processed',s.id),'Source already processed');}
        const lease={run_id:change.run_id,lease_id:change.lease_id,sources:change.sources,expires_at};
        run('INSERT OR REPLACE INTO reservation VALUES (1,?)',json(lease));return structuredClone(lease);
      });
    },
    // Explicit no-op host checkpoint supports CAS/rebase and durable snapshot
    // citations without copying records. Intake/policy import is migration work.
    checkpoint() {return transaction(()=>{const current=latest(),meta=JSON.parse(current.meta);meta.snapshot_id='sqlite:'+randomUUID();insertSnapshot(meta,current.id);return meta;});},
    rebuildIndexes() {
      return transaction(()=>{
        run('DELETE FROM terms');let count=0;
        for(const row of db.prepare('SELECT version,body FROM records').iterate()){indexRecord(row.version,parse(row));count++;}
        return {indexed_versions:count};
      });
    },
    close() {if(!closed){db.close();closed=true;drafts.clear();cursors.clear();}},
  };
  return host;
}
