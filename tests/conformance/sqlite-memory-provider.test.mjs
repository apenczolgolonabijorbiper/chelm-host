import test from '../scenario.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
import {createSqliteMemoryProvider} from '../../lib/sqlite-memory-provider.mjs';

const harness=process.env.CHELM_PROVIDER_HARNESS_ROOT;
const supported=Number(process.versions.node.split('.')[0])>=24;
const enabled=!!harness&&supported;
const sqliteTest=(name,fn)=>test('SQLite: '+name,{skip:!enabled?'Requires Node 24+ and the verified provider Harness':false},fn);
const load=p=>import(pathToFileURL(path.join(harness,p)).href);
let corpus,changeFor,createMemory,recordHost,contract;
if(enabled){
  ({corpus,changeFor}=await load('adapters/conformance/providers/corpus.mjs'));
  ({createMemory}=await load('server/provider-memory.mjs'));
  ({recordHost}=await load('adapters/conformance/providers/record-provider.mjs'));
  contract=await load('server/memory-contract.mjs');
}
async function fixture(t,{initial=corpus(),hooks={},checkBindings=()=>true}={}){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'chelm-sqlite-')),database=path.join(dir,'memory.sqlite');
  const opened=[];let clock=Date.now();
  const options={database,harness,instance_id:initial.meta.instance_id,now:()=>clock,checkBindings,hooks};
  const open=async()=>{const h=await createSqliteMemoryProvider(options);opened.push(h);return h;};
  t.after(()=>{for(const h of opened)h.close();fs.rmSync(dir,{recursive:true,force:true,maxRetries:10,retryDelay:100});});
  const host=await open();await host.initialize(initial);
  return {host,database,options,open,expire:()=>{clock+=900001;}};
}
if(enabled){
  const {providerConformance}=await load('adapters/conformance/provider-suite.mjs');
  providerConformance('Chelm SQLite provider',async t=>{
    let fault,changedSource=false,changedPolicy=false;
    const f=await fixture(t,{checkBindings(){if(changedSource)throw Error('Source changed');if(changedPolicy)throw Error('Policy changed');return true;},hooks:{
      beforeCommit(){if(fault==='before'){fault=null;throw Error('Interrupted before publication');}},
      afterCommit(){if(fault==='after'){fault=null;throw Error('Response lost after publication');}},
    }});
    return {provider:f.host.provider,reserve:c=>f.host.reserve(c),expire:f.expire,
      changeSource(){changedSource=true;},changePolicy(){changedPolicy=true;},advance:()=>f.host.checkpoint(),
      interrupt:point=>{fault=point;},reopen:async()=>{f.host.close();return (await f.open()).provider;}};
  });
}

sqliteTest('two connections see atomic cycles and retain snapshot citations and old receipts',async t=>{
  const f=await fixture(t),first=createMemory(f.host.provider),meta=await first.open(),reader=await f.open(),m=createMemory(reader.provider);
  const observations=await contract.records(f.host.provider,meta.snapshot_id,'observations'),change=changeFor(meta,observations);
  f.host.reserve(change);const draft=await first.prepare(change);
  assert.equal(await m.read(meta.snapshot_id,'claims','clm-new'),null);
  await assert.rejects(m.open(draft.snapshot_id),/expired|unavailable/);
  const result=await first.publish(draft),next=await m.open();assert.equal(next.snapshot_id,result.snapshot_id);
  assert.equal((await m.read(next.snapshot_id,'claims','clm-new')).object.value,'B');
  assert.equal((await m.read(meta.snapshot_id,'claims','clm-old')).status,'active');
  await assert.rejects(m.open('sqlite:unknown'),/unavailable/);
  f.host.checkpoint();f.host.checkpoint();
  assert.equal((await m.recover(change.idempotency_key)).snapshot_id,result.snapshot_id);
  assert.equal((await m.read(result.snapshot_id,'claims','clm-old')).status,'superseded');
});

sqliteTest('indexed selectors preserve exact physical matching and logical retrieval',async t=>{
  const initial=corpus();initial.rows.entities[0].aliases.push('Zażółć 😀 Mixed_CASE');
  const f=await fixture(t,{initial}),p=f.host.provider,meta=await p.open(),reference=recordHost(initial).provider;
  const selectors=[{}, {ids:[]},{ids:['ent-alpha','missing']},{refs:[initial.rows.sources[0].id]},
    {external:{value:'42',namespace:'team-a',scheme:'work'}},{tokens:['zazolc']},{tokens:['mixed_case']},
    {tokens:['absent','first']},{group:{subject_id:'ent-alpha',predicate:'location'}},
    {refs:['ent-alpha'],tokens:['location']},{tokens:[]},{external:{scheme:'work',namespace:'elsewhere',value:'42'}}];
  for(const collection of ['entities','claims','sources'])for(const selector of selectors){
    const actual=await contract.records(p,meta.snapshot_id,collection,selector);
    const expected=await contract.records(reference,initial.meta.snapshot_id,collection,selector);
    assert.deepEqual(actual,expected,JSON.stringify({collection,selector}));
  }
  for(const query of [{query:'Zażółć'},{query:'First'},{entity_id:'ent-alpha'},{claim_ids:['clm-old']},
    {external_id:'42',scheme:'work',namespace:'team-a'},{query:'unknown'}]){
    const actual=await createMemory(p).context(meta.snapshot_id,query),expected=await createMemory(reference).context(initial.meta.snapshot_id,query);
    delete actual.snapshot_id;delete expected.snapshot_id;assert.deepEqual(actual,expected);
  }
});

sqliteTest('chunked evidence verifies hashes and pages across chunk boundaries',async t=>{
  const initial=corpus(),id=initial.rows.observations[1].id;
  const original=initial.evidence.get(id),raw=Buffer.concat([original,Buffer.from('😀 exact evidence '.repeat(12000))]);
  const {parseSource}=await load('server/observation.mjs'),{body,...observation}=parseSource(initial.rows.observations[1].path,raw.toString());
  initial.rows.observations[1]=observation;initial.evidence.set(id,raw);
  const f=await fixture(t,{initial}),p=f.host.provider,s=(await p.open()).snapshot_id;
  for(const offset of [0,65532,65536,raw.length-1,raw.length]){
    const part=await p.evidence({snapshot:s,id,offset,max_bytes:65536});
    assert.deepEqual(Buffer.from(part.base64,'base64'),raw.subarray(offset,offset+65536));
  }
  const {DatabaseSync}=await import('node:sqlite'),db=new DatabaseSync(f.database);
  db.prepare('UPDATE evidence_chunks SET bytes=? WHERE hash=? AND ordinal=1').run(Buffer.from('corrupt'),observation.sha256);db.close();
  await assert.rejects(p.evidence({snapshot:s,id,offset:65536}),/corrupt/);
});

sqliteTest('database scope, storage version and invalid initial data fail closed',async t=>{
  const f=await fixture(t);
  await assert.rejects(createSqliteMemoryProvider({...f.options,instance_id:'another-instance'}),/another instance/);
  await assert.rejects(createSqliteMemoryProvider({...f.options,checkBindings:undefined}),/binding fence/);
  const bad=corpus();bad.rows.claims[0].sources[0].quote='Fabricated';
  const dir=path.dirname(f.database),host=await createSqliteMemoryProvider({...f.options,database:path.join(dir,'invalid.sqlite')});
  try{
    await assert.rejects(host.initialize(bad),/Invalid initial/);
    await assert.rejects(host.provider.open(),/not initialized/);
    await host.initialize(corpus());assert.equal((await host.provider.counts({snapshot:(await host.provider.open()).snapshot_id})).claims,1);
    await assert.rejects(host.initialize(corpus()),/already initialized/);
  }finally{host.close();} // Close before fixture directory removal on Windows.
});

sqliteTest('leases are durable and conflicting reservations cannot steal ownership',async t=>{
  const f=await fixture(t),m=createMemory(f.host.provider),meta=await m.open(),rows=await contract.records(f.host.provider,meta.snapshot_id,'observations'),change=changeFor(meta,rows);
  f.host.reserve(change);const other=await f.open();
  assert.throws(()=>other.reserve({...change,run_id:'other',lease_id:'other'}),/lease is held/);
  // Reopening never renews expiry, nor manufactures a recovered receipt.
  f.expire();const c=await m.prepare(change);await assert.rejects(m.publish(c),/expired/);
  assert.equal(await createMemory(other.provider).recover(change.idempotency_key),null);
});

sqliteTest('a process crash rolls back partial SQL writes and recovers committed receipts',async t=>{
  for(const point of ['before','after']){
    const f=await fixture(t),meta=await f.host.provider.open(),observations=await contract.records(f.host.provider,meta.snapshot_id,'observations'),change=changeFor(meta,observations);
    f.host.reserve(change);f.host.close();
    const worker=path.resolve('tests/fixtures/sqlite-crash-worker.mjs');
    const r=spawnSync(process.execPath,[worker,point,f.database,harness,JSON.stringify(change)],{encoding:'utf8',timeout:30000});
    assert.equal(r.status,73,r.stderr);
    const reopened=await f.open(),m=createMemory(reopened.provider),current=await m.open(),receipt=await m.recover(change.idempotency_key);
    if(point==='before'){
      assert.equal(receipt,null);assert.equal(current.snapshot_id,meta.snapshot_id);assert.equal(await m.read(current.snapshot_id,'claims','clm-new'),null);
      // The durable lease survives the failed transaction and permits a retry.
      assert.equal((await m.publish(await m.prepare(change))).id,change.idempotency_key);
    }else{
      assert.equal(receipt.change_digest,contract.changeIdentity(change));assert.equal(receipt.snapshot_id,current.snapshot_id);
      assert.equal((await m.read(current.snapshot_id,'claims','clm-new')).object.value,'B');
    }
    const {DatabaseSync}=await import('node:sqlite'),db=new DatabaseSync(f.database);
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');db.close();
  }
});

sqliteTest('an asynchronous or failed live binding fence cannot commit',async t=>{
  for(const checkBindings of [()=>false,()=>Promise.resolve(true)]){
    const f=await fixture(t,{checkBindings}),m=createMemory(f.host.provider),meta=await m.open();
    const change=changeFor(meta,await contract.records(f.host.provider,meta.snapshot_id,'observations'));f.host.reserve(change);
    await assert.rejects(m.publish(await m.prepare(change)),/synchronously/);assert.equal(await m.recover(change.idempotency_key),null);
    assert.equal((await m.open()).snapshot_id,meta.snapshot_id);
  }
});

sqliteTest('derived indexes rebuild from authoritative history without changing logical digests',async t=>{
  const f=await fixture(t),p=f.host.provider,meta=await p.open(),before=await (await load('server/provider-validation.mjs')).snapshotDigest(p,meta.snapshot_id);
  const {DatabaseSync}=await import('node:sqlite'),db=new DatabaseSync(f.database);
  db.exec('DELETE FROM terms');db.close();
  assert.equal((await p.scan({snapshot:meta.snapshot_id,collection:'entities',selector:{tokens:['first']}})).items.length,0);
  assert(f.host.rebuildIndexes().indexed_versions>0);
  assert.equal((await p.scan({snapshot:meta.snapshot_id,collection:'entities',selector:{tokens:['first']}})).items[0].id,'ent-alpha');
  assert.equal(await (await load('server/provider-validation.mjs')).snapshotDigest(p,meta.snapshot_id),before);
});

sqliteTest('unknown database formats are refused without modifying user tables',async t=>{
  const f=await fixture(t),database=path.join(path.dirname(f.database),'unrelated.sqlite'),{DatabaseSync}=await import('node:sqlite');
  const db=new DatabaseSync(database);db.exec('CREATE TABLE unrelated (value TEXT); INSERT INTO unrelated VALUES (\'keep\');');db.close();
  await assert.rejects(createSqliteMemoryProvider({...f.options,database}),/identity\/storage/);
  const check=new DatabaseSync(database);assert.equal(check.prepare('SELECT value FROM unrelated').get().value,'keep');
  assert.equal(check.prepare('PRAGMA journal_mode').get().journal_mode,'delete');check.close();
});

sqliteTest('standalone online backup includes committed WAL pages, all snapshots and durable receipts',async t=>{
  const f=await fixture(t),memory=createMemory(f.host.provider),meta=await memory.open();
  const change=changeFor(meta,await contract.records(f.host.provider,meta.snapshot_id,'observations'));f.host.reserve(change);
  const receipt=await memory.publish(await memory.prepare(change));
  const destination=path.join(path.dirname(f.database),'standalone.sqlite'),backup=f.host.backup(destination);
  assert.match(backup.sha256,/^[a-f0-9]{64}$/);
  const restored=await createSqliteMemoryProvider({...f.options,database:destination});
  try{
    assert.deepEqual(restored.snapshots(),f.host.snapshots());
    const m=createMemory(restored.provider);assert.equal((await m.recover(change.idempotency_key)).snapshot_id,receipt.snapshot_id);
    assert.deepEqual(await m.audit(receipt.snapshot_id),[]);
    assert.equal((await m.read(meta.snapshot_id,'claims','clm-old')).status,'active');
    assert.equal((await m.read(receipt.snapshot_id,'claims','clm-old')).status,'superseded');
  }finally{restored.close();}
});
