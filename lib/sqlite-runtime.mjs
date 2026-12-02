// Host lifecycle bridge. Git holds intake/guidance/leases; SQLite alone holds
// canonical semantic memory. No semantic writes are read back from stale JSON.
import fs from 'node:fs';
import {pathToFileURL} from 'node:url';
import {createSqliteMemoryProvider} from './sqlite-memory-provider.mjs';
import {file,read,hash,assert,git,json,now} from './util.mjs';
import {assertWritable,assertAuthority,authorityPath} from './memory-authority.mjs';

const hosts=new Map();
export function closeSqliteRuntimes(){for(const h of hosts.values())h.close();hosts.clear();}
export async function collectState(provider,contract,snapshot){
  const meta=await provider.open({snapshot}),rows={},evidence=new Map();
  for(const c of contract.collections)rows[c]=await contract.records(provider,meta.snapshot_id,c);
  for(const r of rows.observations)evidence.set(r.id,await contract.evidenceBytes(provider,meta.snapshot_id,r.id));
  return {meta,rows,evidence};
}
export async function sqliteRuntime(cfg,base,contract,{database,retained=false}={}) {
  const root=cfg._runtimeRoot;
  assert(root,'provider_activation_required','SQLite requires a verified runtime context');
  const authority=assertAuthority(root,read(file(root,'chelm.runtime.json')));
  database??=authority.database;
  assert(fs.existsSync(database),'provider_missing','Canonical SQLite database is missing; restore its backup, never fall back to JSON');
  const load=p=>import(pathToFileURL(file(cfg.harness.root,p)).href);
  const fence=change=>{
    assert(!retained,'read_only','Retained history cannot accept writes');
    assertWritable(root,'sqlite publication');
    const raw=read(file(root,'chelm.runtime.json'));
    assert(authority.config_identity===assertAuthority(root,raw)?.config_identity,'provider_changed','Runtime authority changed');
    const lease=read(file(cfg.instance.path,'memory/processing-lock.json'));
    assert(lease.status==='processing'&&lease.run_id===change.run_id&&Date.parse(lease.expires_at)>Date.now(),'lease_not_owned','Live lease changed or expired');
    assert(contract.digest((lease.sources??[]).map(({id,sha256})=>({id,sha256})))===contract.digest(change.sources),'source_changed','Live reservation changed');
    const expected=bindings.get(database);
    assert(expected&&expected.policy_id===change.policy_id,'policy_changed','Policy changed');
    assert(git(cfg.instance.path,['rev-parse','HEAD']).trim()===expected.head,'head_moved','Intake/guidance HEAD changed; rebase required');
    for(const [p,digest]of expected.files)assert(fs.existsSync(file(cfg.instance.path,p))&&hash(fs.readFileSync(file(cfg.instance.path,p)))===digest,'policy_changed','Live guidance changed: '+p);
    for(const s of change.sources){const p=expected.sources.get(s.id);assert(p&&hash(fs.readFileSync(file(cfg.instance.path,p)))===s.sha256,'source_changed','Live source changed: '+s.id);}
    return true;
  };
  // Cache only connections. A fresh bridge/binding capture is made for every
  // host call; no draft/candidate or lease ownership is a cached authority.
  const key=database+'\0'+(retained?'retained':'active');
  let host=hosts.get(key);
  if(!host){host=await createSqliteMemoryProvider({database,harness:cfg.harness.root,instance_id:cfg.runtime_id,checkBindings:c=>fences.get(key)(c)});hosts.set(key,host);}
  fences.set(key,fence);
  const p=host.provider;
  async function capture(){
    const original=await base.openMemory({instance_id:cfg.runtime_id}),meta=await original.open();
    const artifacts=await contract.records(original,meta.snapshot_id,'artifacts');
    const lease=JSON.parse(git(cfg.instance.path,['show',meta.snapshot_id+':memory/processing-lock.json']));
    // Keep the last effective kind selection after releasing the control lease;
    // the retained JSON sidecar does not own active SQLite policy metadata.
    const kinds=lease.status==='processing'?[...new Set((lease.sources??[]).map(s=>s.kind).filter(Boolean))]:(await p.open()).policy_kinds??[];
    const {loadGuidance,guidanceIdentity}=await load('server/guidance.mjs'),files=new Map();
    const policy=await loadGuidance(null,{kinds,read:async name=>{
      if(name==='golem.config.json'&&meta.policy.guidance_version.config_sha256===null)throw Object.assign(Error('Missing config'),{code:'ENOENT'});
      const bytes=git(cfg.instance.path,['show',meta.snapshot_id+':'+name],{encoding:null});files.set(name,hash(bytes));return bytes;
    }});
    Object.assign(meta,{policy,policy_id:guidanceIdentity(policy.guidance_version),policy_kinds:kinds});
    const observations=await contract.records(original,meta.snapshot_id,'observations');
    bindings.set(database,{head:meta.snapshot_id,policy_id:meta.policy_id,files:[...files],sources:new Map(observations.map(s=>[s.id,s.path]))});
    return {original,meta,artifacts,observations};
  }
  async function sync({force=false}={}){
    assert(!retained,'read_only','Retained history cannot be synchronized');
    const live=await capture(),current=await p.open();
    const previous=await collectState(p,contract,current.snapshot_id);
    let changed=force||current.policy_id!==live.meta.policy_id;
    for(const o of live.observations){
      const old=previous.rows.observations.find(r=>r.id===o.id);
      assert(!old||old.sha256===o.sha256,'source_changed','Retained source was changed: '+o.id);
      if(!old){previous.rows.observations.push(o);previous.evidence.set(o.id,await contract.evidenceBytes(live.original,live.meta.snapshot_id,o.id));changed=true;}
    }
    for(const a of live.artifacts){const i=previous.rows.artifacts.findIndex(r=>r.id===a.id);if(i<0){previous.rows.artifacts.push(a);changed=true;}else if(contract.digest(a)!==contract.digest(previous.rows.artifacts[i])){previous.rows.artifacts[i]=a;changed=true;}}
    // Intake can create a question, but cannot overwrite an analyzed answer.
    for(const q of await contract.records(live.original,live.meta.snapshot_id,'questions'))if(!previous.rows.questions.some(r=>r.id===q.id)){previous.rows.questions.push(q);changed=true;}
    if(!changed)return current;
    previous.meta={...current,policy:live.meta.policy,policy_id:live.meta.policy_id,policy_kinds:live.meta.policy_kinds};
    return host.replace(previous,{expected:current.snapshot_id,check:()=>git(cfg.instance.path,['rev-parse','HEAD']).trim()===live.meta.snapshot_id});
  }
  async function checkPolicy(policy_id){
    const live=await capture(),expected=bindings.get(database);
    assert(live.meta.policy_id===policy_id,'policy_changed','Live policy changed');
    for(const [p,digest]of expected.files)assert(hash(fs.readFileSync(file(cfg.instance.path,p)))===digest,'policy_changed','Live guidance changed: '+p);
    return true;
  }
  const adapter={...base,
    async status(){const s=await base.status(),meta=await p.open(),done=new Set((await contract.records(p,meta.snapshot_id,'processed')).map(r=>r.id));return {...s,head:meta.snapshot_id,ready:s.ready.filter(r=>!done.has(r.id)),waiting_for_age:s.waiting_for_age.filter(r=>!done.has(r.id))};},
    async claim(args){const s=await adapter.status(),ids=args.ids??s.ready.slice(0,args.max??20).map(r=>r.id);if(!ids.length)return {status:'no-work'};const claimed=await base.claim({...args,ids});if(claimed.status==='no-work')return claimed;return {...claimed,head:(await sync({force:true})).snapshot_id};},
    async renew(args){const renewed=await base.renew(args);return {...renewed,head:(await sync({force:true})).snapshot_id};},
    async reconcile(){await base.reconcile();const s=await base.status();if(s.lease.status==='processing'){
      const meta=await p.open(),done=await Promise.all((s.lease.sources??[]).map(s=>p.read({snapshot:meta.snapshot_id,collection:'processed',id:s.id})));
      if(done.length&&done.every(r=>r.status==='found')){await base['release-error']({run:s.lease.run_id});host.release(s.lease.run_id);}else await sync();
    }return {recovered:true};},
    async 'release-error'(args){const result=await base['release-error'](args);host.release(args.run);return result;},
  };
  const provider={...p,async publish(request){
    const c=changes.get(request.candidate_id);assert(c,'candidate_missing','Reprepare the semantic change');
    await capture();fence(c);const lease=read(file(cfg.instance.path,'memory/processing-lock.json'));host.reserve(c,{expires_at:Date.parse(lease.expires_at)});
    const receipt=await p.publish(request);await adapter.reconcile();return receipt;
  },async prepare(request){const prepared=await p.prepare(request);changes.set(prepared.candidate_id,request.change);return prepared;},async abort(request){changes.delete(request.candidate_id);return p.abort(request);}};
  return {host,provider,adapter,sync,checkPolicy};
}
const bindings=new Map(),fences=new Map(),changes=new Map();

export async function sqliteLearning(cfg,opened,{task,proposal,authorization}) {
  const {provider,contract,meta,lifecycle}=opened,root=cfg._runtimeRoot;
  assertWritable(root,'sqlite learning');
  assert(authorization?.allowed===true&&authorization.task_id===task?.task_id&&authorization.proposal_id===proposal?.proposal_id,'learning_unauthorized','Learning publication is not authorized');
  await lifecycle.checkPolicy(meta.policy_id);
  const s=await collectState(provider,contract,meta.snapshot_id),receipt_path='memory/learning/'+hash(json(proposal.proposal_id))+'.json';
  const prior=s.rows.artifacts.find(r=>r.origin_locator===receipt_path);
  if(prior){const r=JSON.parse(Buffer.from(prior.base64,'base64'));assert(contract.digest(r.proposal)===contract.digest(proposal)&&r.task_id===task.task_id,'learning_conflict','Learning retry differs from receipt');return {status:'already_published',head:meta.snapshot_id,receipt_path};}
  const status=await opened.adapter.status();assert(status.lease.status!=='processing','busy','Release the processing lease before publishing learning');
  const {validateLearning}=await import(pathToFileURL(file(cfg.harness.root,'server/cognitive-task.mjs')).href);
  const errors=validateLearning(proposal,task,{binding:{instance_id:cfg.runtime_id,snapshot_id:meta.snapshot_id,guidance_id:meta.policy_id},claims:s.rows.claims});
  assert(!errors.length,'validation_failed',errors.join('; '));
  assert(!s.rows.hypotheses.some(h=>h.id===proposal.hypothesis_id||h.statement===proposal.statement),'learning_conflict','Duplicate learning hypothesis');
  if(proposal.operation==='correct_hypothesis'){const old=s.rows.hypotheses.find(h=>h.id===proposal.target_id);assert(old&&old.status!=='withdrawn','learning_conflict','Correction target missing or withdrawn');old.status='withdrawn';old.updated_at=now();}
  const at=now();s.meta.updated_at=at;
  s.rows.hypotheses.push({confidence:null,id:proposal.hypothesis_id,statement:proposal.statement,status:'open',updated_at:at,support:proposal.support,refutation:proposal.refutation,confidence_basis:('Unknown confidence. '+proposal.uncertainty.join('; ')).slice(0,4000)});
  const receipt={protocol_version:1,task_id:task.task_id,instance_id:cfg.runtime_id,proposal,published_at:at,authorization_reference:authorization.reference??null};
  s.rows.artifacts.push({id:'artifact-'+contract.digest(receipt_path),origin_locator:receipt_path,base64:Buffer.from(json(receipt)).toString('base64')});
  const result=await lifecycle.host.replace(s,{expected:meta.snapshot_id,check:()=>{assertWritable(root,'sqlite learning');const lease=read(file(cfg.instance.path,'memory/processing-lock.json'));assert(lease.status!=='processing','busy','Lease changed during learning');for(const [p,d]of bindings.get(read(authorityPath(root)).database).files)assert(hash(fs.readFileSync(file(cfg.instance.path,p)))===d,'policy_changed','Live guidance changed');return true;}});
  return {status:'published',head:result.snapshot_id,receipt_path};
}
