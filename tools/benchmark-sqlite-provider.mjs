// Reproducible synthetic provider evidence. No consumer data or model calls.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {performance} from 'node:perf_hooks';
import {createHash,randomUUID} from 'node:crypto';
import {createSqliteMemoryProvider} from '../lib/sqlite-memory-provider.mjs';

const options={};
for(let i=2;i<process.argv.length;i+=2){assert(['--harness','--output'].includes(process.argv[i])&&process.argv[i+1],'Expected --harness PATH --output PATH');options[process.argv[i].slice(2)]=path.resolve(process.argv[i+1]);}
assert(options.harness&&options.output,'Expected --harness PATH --output PATH');
const load=p=>import(pathToFileURL(path.join(options.harness,p)).href);
const [{syntheticState},{parseSource},{createMemory},contract,{corpus},{DatabaseSync}]=await Promise.all([
  load('tools/benchmark-capacity.mjs'),load('server/observation.mjs'),load('server/provider-memory.mjs'),
  load('server/memory-contract.mjs'),load('adapters/conformance/providers/corpus.mjs'),import('node:sqlite')]);
const timed=async fn=>{const start=performance.now(),value=await fn();return {ms:performance.now()-start,value};};
const base=fs.mkdtempSync(path.join(os.tmpdir(),'chelm-sqlite-benchmark-')),samples=[];
try{
  for(const [name,count,entityCount,claimCount]of [['small',20,10,40],['large',1000,1000,4000]]){
    const generated=syntheticState(count,{entities:entityCount,claims:claimCount});
    // Distribute claims into independent adjacency groups so a scoped lookup
    // measures one dependency closure, rather than a single giant star graph.
    for(let i=0;i<claimCount;i++){
      const e=generated.graph.entities[i%entityCount];generated.graph.claims[i].subject_id=e.id;generated.graph.claims[i].attributed_to_id=e.id;
    }
    const initial=corpus();initial.rows=Object.fromEntries(contract.collections.map(c=>[c,[]]));initial.evidence=new Map();
    initial.meta.updated_at=generated.graph.updated_at;
    initial.meta.policy={guidance:'Synthetic SQLite benchmark; no model used.'};initial.meta.policy_id='policy:'+contract.digest(initial.meta.policy);
    for(const c of ['sources','entities','claims'])initial.rows[c]=generated.graph[c];initial.rows.processed=generated.ledger.observations;
    for(const [p,text]of generated.notes){const {body,...o}=parseSource(p,text);initial.rows.observations.push(o);initial.evidence.set(o.id,Buffer.from(text));}
    const pending=randomUUID(),raw=Buffer.from(`---\nid: ${pending}\nrecorded_at: 2026-01-02T00:00:00.000Z\nkind: synthetic\n---\nAdditional exact source.\n`);
    const {body,...observation}=parseSource(`inbox/${pending}.md`,raw.toString());initial.rows.observations.push(observation);initial.evidence.set(pending,raw);
    const database=path.join(base,name+'.sqlite'),opened=await timed(()=>createSqliteMemoryProvider({database,harness:options.harness,instance_id:initial.meta.instance_id,checkBindings:()=>true})),host=opened.value;
    try{
      const initialized=await timed(()=>host.initialize(initial)),m=createMemory(host.provider),meta=await m.open();
      const lookup=await timed(()=>m.read(meta.snapshot_id,'claims','clm-000000'));assert.equal(lookup.value.id,'clm-000000');
      const context=await timed(()=>m.context(meta.snapshot_id,{entity_id:'ent-000000',limit:5}));
      const audit=await timed(()=>m.audit(meta.snapshot_id));assert.deepEqual(audit.value,[]);
      const attempt=randomUUID(),run=randomUUID(),change={provider_version:1,base_snapshot:meta.snapshot_id,policy_id:meta.policy_id,lease_id:run,run_id:run,attempt_id:attempt,idempotency_key:attempt,at:new Date().toISOString(),sources:[{id:pending,sha256:observation.sha256}],operations:[
        {op:'append_journal',record:{id:run,policy_id:meta.policy_id,review:'Synthetic capacity benchmark; no model used.',verification_id:attempt,model:'none'}},
        {op:'append_verification',record:{id:attempt,run_id:run,result:'Deterministic measured conformance only.'}}]};
      host.reserve(change);const prepared=await timed(()=>m.prepare(change)),published=await timed(()=>m.publish(prepared.value));
      assert.equal((await m.recover(attempt)).snapshot_id,published.value.snapshot_id);
      const db=new DatabaseSync(database),plan=db.prepare('EXPLAIN QUERY PLAN SELECT body FROM records WHERE collection=? AND id=? AND first_seq<=? AND (last_seq IS NULL OR last_seq>?)').all('claims','clm-000000',1,1);
      assert(plan.some(r=>r.detail.includes('record_lookup')));const sqliteVersion=db.prepare('SELECT sqlite_version() AS version').get().version;db.close();
      samples.push({name,sources:count,pending_sources:1,entities:entityCount,claims:claimCount,sqlite_version:sqliteVersion,
        database_bytes:fs.statSync(database).size,wal_bytes:fs.existsSync(database+'-wal')?fs.statSync(database+'-wal').size:0,
        open_ms:opened.ms,initialize_and_audit_ms:initialized.ms,exact_lookup_ms:lookup.ms,context_ms:context.ms,
        context_output_bytes:Buffer.byteLength(JSON.stringify(context.value)),changes_bytes:Buffer.byteLength(JSON.stringify(change)),
        audit_ms:audit.ms,prepare_validate_ms:prepared.ms,publish_revalidate_ms:published.ms,
        exact_lookup_plan:plan.map(r=>r.detail),cumulative_process_peak_rss_mib:process.resourceUsage().maxRSS/1024});
    }finally{host.close();}
  }
  const report={schema_version:1,at:new Date().toISOString(),platform:process.platform,os_release:os.release(),node:process.version,
    harness_manifest_sha256:createHash('sha256').update(fs.readFileSync(path.join(options.harness,'RELEASE.json'))).digest('hex'),
    method:'Sequential synthetic small/large fixtures. No LLM. Includes Harness audit/revalidation costs; exact reads use SQL indexes without memory export. RSS is cumulative process peak (not per sample). No IIS, end-to-end migration or >100 MiB graph claim.',samples};
  fs.mkdirSync(path.dirname(options.output),{recursive:true});fs.writeFileSync(options.output,JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report));
}finally{fs.rmSync(base,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
