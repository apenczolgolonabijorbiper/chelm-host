import test from '../scenario.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fixture,ok,executor,git} from '../helpers.mjs';
import {execute} from '../../lib/app.mjs';
import {config} from '../../lib/runtime.mjs';
import {memoryMigration} from '../../lib/memory-migration.mjs';
import {openMemory} from '../../lib/memory-provider.mjs';
import {closeSqliteRuntimes} from '../../lib/sqlite-runtime.mjs';
import {remoteCall} from '../../lib/remote.mjs';
import {createAdapter} from '../../lib/backend.mjs';
import {hash} from '../../lib/util.mjs';

const harness=process.env.CHELM_PROVIDER_HARNESS_ROOT;
const migrationTest=(name,fn)=>test('Migration: '+name,{skip:!harness||Number(process.versions.node.split('.')[0])<24?'Requires Node 24 and published provider Harness':false},fn);
function setup(t){const f=fixture({after(fn){t.after(()=>{closeSqliteRuntimes();return fn();});}});ok('memory','upgrade',f.root,undefined,{harness,apply:true});return f;}
const call=(f,cmd,sub,input={})=>execute(cmd,sub,{runtime:f.root},input);
const work=(f,tool,args={},hooks={})=>remoteCall(f.root,'migration-fixture','chelm_memory_'+tool,args,hooks);
const binding=w=>({work_id:w.work_id,attempt:w.attempt});
async function source(f,text){
  const result=await call(f,'submit',undefined,{subject_id:randomUUID(),groups:[{kind:'record',lines:[text]}]});
  const id=result.groups[0].observation_ids[0],instance=config(f.root).instance.path,p=path.join(instance,'inbox',id+'.md');
  fs.writeFileSync(p,fs.readFileSync(p,'utf8').replace(/^recorded_at: .*$/m,'recorded_at: '+new Date(Date.now()-120000).toISOString()));
  fs.rmSync(path.join(instance,'evidence',id+'.json'),{force:true});
  await call(f,'index');return id;
}
async function cycle(f,text,{correct,beforeSubmit}={}){
  const id=await source(f,text),w=await work(f,'next',{request_id:randomUUID(),executor}),at=new Date().toISOString(),attempt_id=randomUUID();
  assert.equal(w.sources.length,1);
  const raw=await work(f,'source',{...binding(w),source_id:id}),quote=Buffer.from(raw.base64,'base64').toString('utf8').split('\n---\n').slice(1).join('\n---\n').trim();
  const entity=correct?.entity??'ent-'+id,claim='clm-'+id;
  const operations=correct?[{op:'extend_entity',id:entity,source_ids:[id]},{op:'set_claim_status',id:correct.claim,status:'superseded'}]:[{op:'add_entity',record:{id:entity,type:'other',kind:'record',label:'Fixture',aliases:[],source_ids:[id],uncertainty:[],created_at:at}}];
  operations.push({op:'add_claim',record:{id:claim,subject_id:entity,attributed_to_id:entity,predicate:'describes',object:{value:text},classification:'source_assertion',sources:[{observation_id:id,quote}],asserted_at:w.sources[0].recorded_at,valid_time:{from:null,to:null,expression:null,precision:'unknown'},status:'active',supersedes:correct?[correct.claim]:[],uncertainty:[],created_at:at}},
    {op:'append_journal',record:{id:w.run_id,policy_id:w.policy_id,review:'Deterministic migration fixture. Warnings reviewed. No language model used.',verification_id:attempt_id,model:executor.model}},
    {op:'append_verification',record:{id:attempt_id,run_id:w.run_id,result:'Fixture checks; original verification retained.'}});
  const change={provider_version:1,base_snapshot:w.snapshot_id,policy_id:w.policy_id,lease_id:w.run_id,run_id:w.run_id,attempt_id,idempotency_key:'cycle-'+w.run_id,at,sources:w.sources.map(({id,sha256})=>({id,sha256})),operations};
  const slot=w.output_slots[0].slot_id;
  await work(f,'stage',{...binding(w),slot_id:slot,revision:1,offset:0,text:JSON.stringify(change),final:true});
  const candidate={...binding(w),outputs:[{slot_id:slot,revision:1}]},valid=await work(f,'validate',candidate);
  await beforeSubmit?.({w,id,candidate,valid});
  const receipt=await work(f,'submit',{...candidate,candidate_digest:valid.candidate_digest,submission_id:'submit-'+w.run_id});
  return {id,entity,claim,receipt,change,w};
}
async function migrate(f,target){
  const stage=await call(f,'memory-migration','start',{target});assert.equal(stage.status,'verified');
  assert(stage.verification.snapshots.every(s=>s.errors.length===0));
  const active=await call(f,'memory-migration','activate');assert.equal(active.status,'active');return active;
}

migrationTest('JSON → SQLite → JSON retains post-cutover corrections, receipts, exact sources and old citations',async t=>{
  const f=setup(t),before=await cycle(f,'Original fact 😀'),original=config(f.root).instance.path;
  const old=await openMemory(config(f.root)),oldSnapshot=old.meta.snapshot_id;
  const plan=await call(f,'memory-migration','plan',{target:'sqlite'});assert.equal(plan.status,'ready');
  assert.equal(config(f.root).memory.kind,'json-git');
  const forward=await migrate(f,'sqlite');assert(fs.existsSync(forward.backup.instance));
  assert.match((await call(f,'status')).head,/^[a-f0-9]{40}$/);
  assert.equal((await openMemory(config(f.root),oldSnapshot)).meta.snapshot_id,oldSnapshot);
  const correction=await cycle(f,'Corrected fact 😀',{correct:before});
  const sqlite=await openMemory(config(f.root)),sqliteSnapshot=sqlite.meta.snapshot_id;
  assert.equal((await sqlite.memory.read(sqliteSnapshot,'claims',before.claim)).status,'superseded');
  assert.equal((await sqlite.memory.read(sqliteSnapshot,'claims',correction.claim)).object.value,'Corrected fact 😀');
  const reverse=await migrate(f,'json-git'),after=await openMemory(config(f.root));
  assert.equal((await after.memory.read(after.meta.snapshot_id,'claims',before.claim)).status,'superseded');
  assert.equal((await after.memory.read(after.meta.snapshot_id,'claims',correction.claim)).object.value,'Corrected fact 😀');
  assert.equal((await after.memory.recover(correction.change.idempotency_key)).snapshot_id,correction.receipt.snapshot_id);
  assert.deepEqual(await after.memory.audit(after.meta.snapshot_id),[]);
  const retained=await openMemory(config(f.root),sqliteSnapshot);
  assert.equal((await retained.memory.read(retained.meta.snapshot_id,'claims',correction.claim)).id,correction.claim);
  assert(fs.existsSync(reverse.backup.sqlite.database));
  const retired=createAdapter({instance:original,harness,provider_v1:true});
  await assert.rejects(retired.claim(),/Retired memory instance/);
  assert.equal((await work(f,'status',binding(correction.w))).receipt.id,correction.receipt.id);
});

migrationTest('durable gate blocks writes, cancel retains source and staging, and selection edits fail closed',async t=>{
  const f=setup(t),original=config(f.root).instance.path;
  const registers=path.join(original,'.golem-indexer-locks');fs.mkdirSync(registers,{recursive:true});const active=path.join(registers,'12345-'+randomUUID());fs.writeFileSync(active,'12345\n');
  await assert.rejects(call(f,'memory-migration','plan',{target:'sqlite'}),{code:'busy'});fs.rmSync(active);
  const staged=await call(f,'memory-migration','start',{target:'sqlite'});
  await assert.rejects(call(f,'submit',undefined,{groups:[{kind:'record',lines:['blocked']}]}),{code:'migration_in_progress'});
  await assert.rejects(work(f,'next',{request_id:'blocked',executor}),{code:'migration_in_progress'});
  assert.equal(config(f.root).instance.path,original);
  const pathConfig=path.join(f.root,'chelm.runtime.json'),raw=fs.readFileSync(pathConfig,'utf8'),changed=JSON.parse(raw);changed.memory={...changed.memory,kind:'sqlite',storage_version:1};fs.writeFileSync(pathConfig,JSON.stringify(changed));
  assert.throws(()=>config(f.root),{code:'provider_activation_required'});fs.writeFileSync(pathConfig,raw);
  await call(f,'memory-migration','cancel');assert(fs.existsSync(staged.backup.instance));
  assert.equal((await call(f,'memory-migration','status')).status,'cancelled');
});

migrationTest('activation response loss recovers one authority and retries are idempotent',async t=>{
  const f=setup(t);await call(f,'memory-migration','start',{target:'sqlite'});
  await assert.rejects(memoryMigration(f.root,'activate',{}, {afterConfig(){throw Error('response lost');}}),/response lost/);
  assert.throws(()=>config(f.root),{code:'migration_recovery_required'});
  const recovered=await call(f,'memory-migration','recover');assert.equal(recovered.status,'active');
  assert.equal((await call(f,'memory-migration','recover')).migration_id,recovered.migration_id);
  assert.equal(config(f.root).memory.kind,'sqlite');
});

migrationTest('interrupted imports resume from immutable source; stale/corrupt staging cannot activate',async t=>{
  const f=setup(t),cfg=config(f.root),head=git(cfg.instance.path,'rev-parse','HEAD');
  await assert.rejects(memoryMigration(f.root,'start',{target:'sqlite'},{afterImport(){throw Object.assign(Error('disk full'),{code:'ENOSPC'});}}),/disk full/);
  assert.equal(git(cfg.instance.path,'rev-parse','HEAD'),head);
  await assert.rejects(call(f,'memory-migration','activate'),{code:'migration_unverified'});
  const resumed=await call(f,'memory-migration','resume');assert.equal(resumed.status,'verified');
  const marker=JSON.parse(fs.readFileSync(path.join(f.root,'host/memory-migration.json'))),p=path.join(marker.target_instance,'instance/purpose.md');
  fs.appendFileSync(p,'tampered');await assert.rejects(call(f,'memory-migration','activate'),{code:'migration_corrupt'});
  await call(f,'memory-migration','resume');await call(f,'memory-migration','activate');
});

migrationTest('active assignments, live source edits and missing SQLite never fall back to stale JSON',async t=>{
  const f=setup(t);await source(f,'Pending work');const w=await work(f,'next',{request_id:'held',executor});
  await assert.rejects(call(f,'memory-migration','start',{target:'sqlite'}),{code:'busy'});
  await work(f,'abandon',binding(w));await migrate(f,'sqlite');
  const a=JSON.parse(fs.readFileSync(path.join(f.root,'host/memory-authority.json')));closeSqliteRuntimes();
  fs.renameSync(a.database,a.database+'.retained');
  await assert.rejects(openMemory(config(f.root)),{code:'provider_missing'});
  fs.renameSync(a.database+'.retained',a.database);
});

migrationTest('process exits at import, verification and cutover boundaries recover without duplicate authority',async t=>{
  for(const point of ['afterImport','afterVerify','beforeActivation','afterConfig','afterAuthority']){
    const f=setup(t),activation=['beforeActivation','afterConfig','afterAuthority'].includes(point);
    if(activation)await call(f,'memory-migration','start',{target:'sqlite'});
    const result=spawnSync(process.execPath,[path.resolve('tests/fixtures/migration-crash-worker.mjs'),f.root,activation?'activate':'start',point],{encoding:'utf8',timeout:60000});
    assert.equal(result.status,73,result.stderr);
    const pending=await call(f,'memory-migration','status');assert.notEqual(pending.status,'active');
    if(activation){assert.throws(()=>config(f.root),{code:'migration_recovery_required'});await call(f,'memory-migration','recover');}
    else {assert.equal(config(f.root).memory.kind,'json-git');await call(f,'memory-migration','resume');await call(f,'memory-migration','activate');}
    assert.equal(config(f.root).memory.kind,'sqlite');
    assert.equal((await call(f,'memory-migration','status')).status,'active');
  }
});

migrationTest('permission failure replacing config leaves a recoverable verified cutover intent',async t=>{
  const f=setup(t);await call(f,'memory-migration','start',{target:'sqlite'});
  const rename=fs.renameSync;
  try{
    await assert.rejects(memoryMigration(f.root,'activate',{}, {beforeActivation(){
      fs.renameSync=(from,to)=>{if(to===path.join(f.root,'chelm.runtime.json'))throw Object.assign(Error('permission denied'),{code:'EACCES'});return rename(from,to);};
    }}),{code:'EACCES'});
  }finally{fs.renameSync=rename;}
  assert.throws(()=>config(f.root),{code:'migration_recovery_required'});
  await call(f,'memory-migration','recover');assert.equal(config(f.root).memory.kind,'sqlite');
});

migrationTest('post-cutover live source and policy drift cannot publish semantic changes',async t=>{
  for(const policy of [false,true]){
    const f=setup(t);await migrate(f,'sqlite');let workUnit,changed,original;
    await assert.rejects(cycle(f,'Fresh source',{beforeSubmit({w,id}){
      workUnit=w;const instance=config(f.root).instance.path;changed=path.join(instance,policy?'instance/purpose.md':'inbox/'+id+'.md');original=fs.readFileSync(changed);fs.appendFileSync(changed,'drift');
    }}),{code:policy?'policy_changed':'source_changed'});
    fs.writeFileSync(changed,original);await work(f,'abandon',binding(workUnit));
    const opened=await openMemory(config(f.root));assert.equal((await opened.provider.counts({snapshot:opened.meta.snapshot_id})).claims,0);
  }
});

migrationTest('authorized cognitive learning publishes once in SQLite and survives reversal with task references',async t=>{
  const f=setup(t);await migrate(f,'sqlite');
  const task=(await call(f,'task','create',{idempotency_key:'learning-task',text:'Identify an uncertainty.',mode:'propose_learning'})).task;
  const remote=(tool,args)=>remoteCall(f.root,'cognitive-fixture',tool,args);
  const w=await remote('chelm_request_work',{work_kind:'cognitive',request_id:'learn',executor,task_id:task.task_id});
  await remote('chelm_cognitive_read',{...binding(w),request_id:'round',operation:'round'});
  await remote('chelm_cognitive_read',{...binding(w),request_id:'context',operation:'context',options:{current:false}});
  const audit=await remote('chelm_cognitive_read',{...binding(w),request_id:'receipt',operation:'receipt'});
  const result={protocol_version:1,task_id:task.task_id,binding:w.task.binding,outcome:'insufficient',answer:'No processed evidence exists.',findings:[],questions:[],uncertainty:['No supporting source.'],stop_reason:'missing_evidence',coverage:audit.coverage,usage:audit.usage,model:{requested:null,observed:null,configuration:'Scripted fixture; no LLM.',cost:null}};
  const proposal={protocol_version:1,proposal_id:'sqlite-learning',task_id:task.task_id,binding:w.task.binding,operation:'add_hypothesis',target_id:null,hypothesis_id:'hyp-sqlite-learning',statement:'A source may clarify the uncertainty.',support:[],refutation:[],uncertainty:['No independent verification.'],rationale:'Missing evidence.',verification_needed:['Collect a source.']};
  const outputs=[];
  for(const [name,value]of Object.entries({'result.json':result,'learning.json':proposal})){
    const slot=w.output_slots.find(s=>s.path===name);
    await remote('chelm_stage_output',{...binding(w),slot_id:slot.slot_id,revision:1,offset:0,text:JSON.stringify(value),final:true});outputs.push({slot_id:slot.slot_id,revision:1});
  }
  const candidate={...binding(w),outputs},valid=await remote('chelm_validate_candidate',candidate);
  await remote('chelm_submit_candidate',{...candidate,candidate_digest:valid.candidate_digest,submission_id:'learning-result'});
  assert.equal((await call(f,'task','get',{task_id:task.task_id})).task.stale,false);
  const learning=await call(f,'task','learning',{task_id:task.task_id,work_id:w.work_id,allowed:true,reference:'Fixture application authorization'});
  assert.equal(learning.learning.state,'committed',JSON.stringify(learning));
  assert.deepEqual((await call(f,'task','learning',{task_id:task.task_id,work_id:w.work_id,allowed:true,reference:'Retry'})).learning,learning.learning);
  await migrate(f,'json-git');const opened=await openMemory(config(f.root));
  assert.equal((await opened.memory.read(opened.meta.snapshot_id,'hypotheses',proposal.hypothesis_id)).statement,proposal.statement);
  assert.equal((await call(f,'task','get',{task_id:task.task_id})).task.learning.state,'committed');
});

migrationTest('custom guidance paths are fenced and selected kind sections remain bound after lease release',async t=>{
  const f=setup(t),instance=config(f.root).instance.path;
  f.write('custom/core.md','Custom core guidance.');f.write('custom/record.md','Record-specific guidance.');
  f.write('golem.config.json',{schema_version:1,profile:{path:'custom/core.md',sections:[{id:'records',path:'custom/record.md',kinds:['record']}]}});
  git(instance,'add','.');git(instance,'-c','user.name=Fixture','-c','user.email=fixture@local','commit','-qm','Custom guidance fixture');
  await migrate(f,'sqlite');await cycle(f,'A record.');
  const opened=await openMemory(config(f.root));assert(opened.meta.policy.guidance.includes('Record-specific guidance.'));
  assert.deepEqual(opened.meta.policy_kinds,['record']);
  let w,core;
  await assert.rejects(cycle(f,'Another record.',{beforeSubmit({w:unit}){w=unit;core=path.join(config(f.root).instance.path,'custom/core.md');fs.appendFileSync(core,'Changed');}}),{code:'policy_changed'});
  fs.writeFileSync(core,'Custom core guidance.');await work(f,'abandon',binding(w));
});
