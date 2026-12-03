import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {file,read,assert,hash,git,safeAbs,now,lock,snapshot} from './util.mjs';
import {config} from './runtime.mjs';
import {openMemory,selection} from './memory-provider.mjs';
import {createSqliteMemoryProvider} from './sqlite-memory-provider.mjs';
import {closeSqliteRuntimes} from './sqlite-runtime.mjs';
import {assignments,terminal} from './remote-state.mjs';
import {instanceDrafts,indexerLock} from './instance-operational.mjs';
import {authorityPath,migrationPath,configIdentity,durableWrite} from './memory-authority.mjs';

const save=(root,m)=>{const value={...m,updated_at:now()};durableWrite(file(m.directory,'migration.json'),value);durableWrite(migrationPath(root),value);};
const load=(cfg,p)=>import(pathToFileURL(file(cfg.harness.root,p)).href);
const selected=kind=>kind==='sqlite'?{...selection,kind,storage_version:1}:{...selection};
const recovery=['Inspect memory-migration status.','Use resume for staging/verification failures; activate only after verification.','Use recover after interrupted activation; it completes the recorded verified cutover.','Cancel is available before activation. After activation use a NEW reverse migration from current data.','Retained backups and original stores are never deleted automatically.'];
function treeHash(instance){return hash(JSON.stringify([...snapshot(instance)].map(([p,b])=>[p,hash(b)]).sort((a,b)=>a[0].localeCompare(b[0]))));}
function inventory(root){
  const rows=[];
  for(const name of ['conversation','tasks','remote','intake','requests','workers.json']){
    const p=file(root,'host/'+name);if(!fs.existsSync(p))continue;
    const files=fs.statSync(p).isDirectory()?fs.readdirSync(p,{recursive:true}).map(s=>path.join(p,s)):[p];
    for(const f of files)if(fs.statSync(f).isFile())rows.push([path.relative(root,f).replaceAll('\\','/'),hash(fs.readFileSync(safeAbs(f)))]);
  }
  return rows.sort((a,b)=>a[0].localeCompare(b[0]));
}
async function settled(root,cfg){
  assert(cfg.memory,'provider_required','Run memory upgrade to select the JSON provider before migration');
  for(const p of ['host/publication-pending.json','host/adoption-pending.json','host/session/pending.json'])assert(!fs.existsSync(file(root,p)),'recovery_required','Settle pending publication/session recovery: '+p);
  assert(!fs.existsSync(path.join(cfg.instance.path,'.git/golem-adapter-operation.lock'))&&!(fs.existsSync(file(cfg.instance.path,indexerLock))&&fs.statSync(file(cfg.instance.path,indexerLock)).size>0),'busy','Drain adapter/indexer operations before migration');
  const registers=file(cfg.instance.path,'.golem-indexer-locks');
  assert(!fs.existsSync(registers)||fs.readdirSync(registers).length===0,'busy','Stop indexers and settle their process registers before migration');
  assert(instanceDrafts(cfg.instance.path).length===0,'busy','Settle instance drafts before migration');
  const work=assignments(root);assert(work.every(a=>terminal.has(a.status)&&!['publishing','blocked'].includes(a.learning?.state)),'busy','Settle all worker assignments and learning publication, including expired work');
  const opened=await openMemory(cfg),status=await opened.adapter.status();
  assert(!status.recovery_required&&status.lease.status!=='processing','busy','Drain processing leases and recovery, including expired leases');
  git(cfg.instance.path,['fsck','--full','--no-dangling']);
  const errors=await opened.memory.audit(opened.meta.snapshot_id);
  assert(!errors.length,'validation_failed','Source memory audit failed',{errors});
  return opened;
}
async function identity(root,cfg,opened){
  const {snapshotDigest}=await load(cfg,'server/provider-validation.mjs');
  return {config:configIdentity(read(file(root,'chelm.runtime.json'))),harness_manifest:hash(fs.readFileSync(file(cfg.harness.root,'RELEASE.json'))),head:git(cfg.instance.path,['rev-parse','HEAD']).trim(),tree:treeHash(cfg.instance.path),snapshot:opened.meta.snapshot_id,logical:await snapshotDigest(opened.provider,opened.meta.snapshot_id),references:hash(JSON.stringify(inventory(root)))};
}
function same(a,b){return JSON.stringify(a)===JSON.stringify(b);}
async function preflight(root,target){
  assert(['sqlite','json-git'].includes(target),'usage','Specify target sqlite or json-git');
  assert(Number(process.versions.node.split('.')[0])>=24,'node_unsupported','Migration and SQLite require Node 24+');
  const cfg=config(root);assert(cfg.memory?.kind!==target,'provider_already_selected','Target provider is already active');
  const opened=await settled(root,cfg),source=await identity(root,cfg,opened),counts=await opened.provider.counts({snapshot:opened.meta.snapshot_id});
  let bytes=0,records=0;
  const snapshots=cfg.memory.kind==='sqlite'?opened.lifecycle.host.snapshots():[opened.meta.snapshot_id];
  for(const snapshot_id of snapshots){
    const errors=await opened.memory.audit(snapshot_id);assert(!errors.length,'validation_failed','Retained source snapshot failed audit',{snapshot_id,errors});
    if(target==='json-git')await jsonEnvelope(cfg,opened,snapshot_id);
    for(const c of opened.contract.collections)for await(const r of opened.contract.pages(opened.provider,snapshot_id,c)){
      bytes+=Buffer.byteLength(JSON.stringify(r))+512;records++;
      if(c==='observations'){const evidence=await opened.provider.evidence({snapshot:snapshot_id,id:r.id,offset:0,max_bytes:1});assert(evidence.status==='found','source_missing','Retained source bytes are unavailable');bytes+=Math.ceil(evidence.total_bytes*1.4);}
    }
  }
  const totalTree=Number(git(cfg.instance.path,['ls-tree','-rl','HEAD']).split('\n').reduce((n,r)=>n+Number(r.match(/ blob [a-f0-9]+\s+(\d+)\t/)?.[1]??0),0));
  // The actual JSON image is checked as well before any writes. Estimates alone
  // cannot establish the JSON adapter's 64 MiB envelope.
  const stat=fs.statfsSync(root),free=Number(stat.bavail)*Number(stat.bsize),estimated=4*(bytes+totalTree+directoryBytes(cfg.instance.path)+directoryBytes(file(root,'host')));
  assert(free>estimated,'capacity_exceeded','Insufficient staging/backup disk space',{free_bytes:free,estimated_required_bytes:estimated});
  return {cfg,opened,report:{status:'ready',target,source,counts,logical_bytes:bytes,snapshots:snapshots.length,records_to_verify:records,estimated_required_bytes:estimated,free_bytes:free,json_tree_limit_bytes:64*1024*1024,recovery}};
}
function directoryBytes(dir){let n=0;if(!fs.existsSync(dir))return n;for(const p of fs.readdirSync(dir,{recursive:true})){const s=fs.lstatSync(safeAbs(path.join(dir,p)));assert(!s.isSymbolicLink(),'unsafe_path','Linked storage refused');if(s.isFile())n+=s.size;}return n;}
async function jsonEnvelope(cfg,opened,snapshot_id=opened.meta.snapshot_id){
  const {collectState}=await import('./sqlite-runtime.mjs'),state=await collectState(opened.provider,opened.contract,snapshot_id);
  const {encodeJsonSnapshot}=await load(cfg,'adapters/reference-json/provider.mjs');
  state.files=new Map(state.rows.artifacts.map(r=>[r.origin_locator,Buffer.from(r.base64,'base64')]));
  for(const o of state.rows.observations)state.files.set(o.path,state.evidence.get(o.id));
  state.policy_kinds=state.meta.policy_kinds??[];
  const files=encodeJsonSnapshot(state),bytes=[...files.values()].reduce((n,b)=>n+b.length,0);
  assert(bytes+1024*1024<=64*1024*1024,'capacity_exceeded','Reverse migration exceeds the JSON/Git tree envelope; retain SQLite and reduce supported scope explicitly',{bytes,limit:64*1024*1024});
  return files;
}
async function* stream(p){for await(const line of readline.createInterface({input:fs.createReadStream(p),crlfDelay:Infinity}))if(line)yield JSON.parse(line);}
function copyInstance(from,to){
  assert(!fs.existsSync(to),'migration_target_exists','Refusing to overwrite an existing migration destination');
  fs.cpSync(from,to,{recursive:true,dereference:false});
  fs.rmSync(path.join(to,'.git/chelm-memory-owner.json'),{force:true});
}
async function build(root,m,hooks){
  const cfg=config(root),opened=await settled(root,cfg);
  assert(same(await identity(root,cfg,opened),m.source),'source_changed','Source changed since migration planning; cancel and make a new plan');
  const dir=m.directory,exportPath=file(dir,'logical.jsonl');
  if(!m.backup){
    const backup=file(dir,'backup');fs.rmSync(backup,{recursive:true,force:true});fs.mkdirSync(backup,{recursive:true});
    copyInstance(cfg.instance.path,file(dir,'backup/instance'));
  }
  if(!m.backup){
    const host=file(dir,'backup/host');fs.mkdirSync(host,{recursive:true});
    for(const name of ['conversation','tasks','remote','intake','requests','workers.json']){const p=file(root,'host/'+name);if(fs.existsSync(p))fs.cpSync(p,file(host,name),{recursive:true,dereference:false});}
    durableWrite(file(dir,'backup/chelm.runtime.json'),read(file(root,'chelm.runtime.json')));
    m.backup={instance:file(dir,'backup/instance'),config:file(dir,'backup/chelm.runtime.json'),references:inventory(root)};
    if(cfg.memory.kind==='sqlite')m.backup.sqlite=opened.lifecycle.host.backup(file(dir,'backup/memory.sqlite'));
    syncFiles(file(dir,'backup'));save(root,m);
  }
  assert(treeHash(m.backup.instance)===m.source.tree,'migration_corrupt','Source backup differs from its manifest');
  m.phase='exporting';save(root,m);
  const snapshots=cfg.memory.kind==='sqlite'?opened.lifecycle.host.snapshots():[opened.meta.snapshot_id];
  if(m.target==='json-git')for(const s of snapshots)await jsonEnvelope(cfg,opened,s);
  const fd=fs.openSync(exportPath,'w');
  try{for await(const entry of opened.transfer.exportMemory(opened.provider,snapshots))fs.writeFileSync(fd,JSON.stringify(entry)+'\n');fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  delete m.target_tree;delete m.target_head;delete m.verification;
  m.stream_sha256=hash(fs.readFileSync(exportPath));m.snapshots=snapshots;m.phase='importing';save(root,m);await hooks.afterExport?.(m);
  // Only this migration's isolated staging files may be recreated on resume.
  const target=file(dir,'target');closeSqliteRuntimes();fs.rmSync(target,{recursive:true,force:true});fs.mkdirSync(target);
  const instance=file(target,'instance');copyInstance(cfg.instance.path,instance);
  const {createJsonTransferReceiver,decodeJsonSnapshot}=await load(cfg,'adapters/reference-json/provider.mjs');
  const aliases=[];let sql;
  try{
    if(m.target==='sqlite')sql=await createSqliteMemoryProvider({database:file(target,'memory.sqlite'),harness:cfg.harness.root,instance_id:cfg.runtime_id,checkBindings:()=>{throw Error('Staging is read-only');}});
    const receiver=createJsonTransferReceiver({publish:async({snapshots:staged,stream_checksum})=>{
      for(const [origin,s]of staged){
        let id;
        if(sql){const state=await decodeJsonSnapshot({files:s.files,snapshot_id:s.snapshot_id,instance_id:cfg.runtime_id});const current=sql.snapshots().at(-1);id=(await sql.replace(state,{expected:current,origin})).snapshot_id;}
        else{
          // Each imported historical snapshot is a complete image. Later intake
          // files in the cloned control tree must not leak into an older image.
          for(const p of snapshot(instance).keys())if(!s.files.has(p)&&p!=='memory/processing-lock.json')fs.rmSync(file(instance,p),{force:true});
          for(const [p,b]of s.files){fs.mkdirSync(path.dirname(file(instance,p)),{recursive:true});fs.writeFileSync(file(instance,p),b);}
          git(instance,['add','--all']);git(instance,['-c','user.name=chelm-host','-c','user.email=chelm-host@local','commit','-q','--allow-empty','-m','migration: logical snapshot from '+origin]);id=git(instance,['rev-parse','HEAD']).trim();
        }
        aliases.push({origin_snapshot:origin,target_snapshot:id,physical_identity_preserved:false});
      }
      return {stream_checksum};
    }});
    await opened.transfer.importMemory(stream(exportPath),receiver);
    await hooks.afterImport?.(m);
    m.aliases=aliases;m.target_instance=instance;m.database=sql?file(target,'memory.sqlite'):null;
  }finally{sql?.close();}
  m.phase='verifying';save(root,m);
  await verify(root,m);m.phase='verified';save(root,m);await hooks.afterVerify?.(m);
  return publicReport(m);
}
async function targetProvider(root,m){
  const cfg=read(file(m.directory,'backup/chelm.runtime.json'));cfg.harness.root=path.resolve(root,cfg.harness.root);cfg.instance.path=path.resolve(root,cfg.instance.path);
  const next={...cfg,instance:{...cfg.instance,path:m.target_instance},memory:selected(m.target)};
  const contract=await load(cfg,'server/memory-contract.mjs');
  if(m.target==='sqlite'){
    assert(fs.existsSync(m.database),'provider_missing','Staged SQLite database is missing');
    const host=await createSqliteMemoryProvider({database:m.database,harness:cfg.harness.root,instance_id:cfg.runtime_id,checkBindings:()=>{throw Error('Staging is read-only');}});
    return {provider:host.provider,close:()=>host.close(),cfg,contract};
  }
  const {createAdapter}=await import('./backend.mjs'),a=createAdapter({instance:next.instance.path,harness:cfg.harness.root,git:cfg.harness.git,provider_v1:true});
  return {provider:await a.openMemory({instance_id:cfg.runtime_id}),close(){},cfg,contract};
}
async function verify(root,m){
  if(m.target_tree)assert(treeHash(m.target_instance)===m.target_tree&&git(m.target_instance,['rev-parse','HEAD']).trim()===m.target_head&&!git(m.target_instance,['status','--porcelain','--untracked-files=all']).trim(),'migration_corrupt','Staged control/history image changed after sealing');
  assert(hash(fs.readFileSync(file(m.directory,'logical.jsonl')))===m.stream_sha256,'migration_corrupt','Export checksum changed');
  const target=await targetProvider(root,m),{snapshotDigest,validateSnapshot}=await load(target.cfg,'server/provider-validation.mjs');
  const reports=[];
  try{
    for await(const entry of stream(file(m.directory,'logical.jsonl')))if(entry.type==='snapshot'){
      const alias=m.aliases.find(a=>a.origin_snapshot===entry.origin_snapshot);assert(alias,'migration_corrupt','Missing snapshot alias');
      const errors=await validateSnapshot(target.provider,alias.target_snapshot);
      assert(!errors.length,'validation_failed','Destination audit failed',{errors});
      const digest=await snapshotDigest(target.provider,alias.target_snapshot);
      if(digest!==entry.logical_digest){
        const mismatches=[];
        const meta=await target.provider.open({snapshot:alias.target_snapshot});
        for(const k of ['updated_at','policy_id','policy'])if(target.contract.digest(meta[k])!==target.contract.digest(entry.meta[k]))mismatches.push('meta.'+k);
        for await(const row of stream(file(m.directory,'logical.jsonl')))if(row.type==='record'&&row.origin_snapshot===entry.origin_snapshot){const found=await target.provider.read({snapshot:alias.target_snapshot,collection:row.collection,id:row.record.id});if(target.contract.digest(found.record??null)!==target.contract.digest(row.record))mismatches.push(row.collection+'/'+row.record.id);}
        const ids=new Map(target.contract.collections.map(c=>[c,new Set()]));
        for await(const row of stream(file(m.directory,'logical.jsonl')))if(row.type==='record'&&row.origin_snapshot===entry.origin_snapshot)ids.get(row.collection).add(row.record.id);
        for(const c of target.contract.collections)for await(const r of target.contract.pages(target.provider,alias.target_snapshot,c))if(!ids.get(c).has(r.id))mismatches.push('extra '+c+'/'+r.id);
        assert(false,'migration_corrupt','Logical state/evidence differs from source: '+mismatches.join(', '));
      }
      reports.push({...alias,logical_digest:digest,counts:await target.provider.counts({snapshot:alias.target_snapshot}),errors});
    }
    assert(reports.length===m.snapshots.length,'migration_corrupt','Incomplete destination snapshot scope');
    m.verification={at:now(),kind:'host logical equivalence and semantic audit; original verification records retained verbatim',snapshots:reports};
    m.target_tree=treeHash(m.target_instance);m.target_head=git(m.target_instance,['rev-parse','HEAD']).trim();
  }finally{target.close();}
}
function publicReport(m){return {migration_id:m.id,status:m.phase,target:m.target,source:m.source,backup:m.backup??null,verification:m.verification??null,aliases:m.aliases??[],error:m.error??null,recovery};}
async function activate(root,m,hooks){
  const cfg=config(root),opened=await settled(root,cfg);
  assert(m.phase==='verified','migration_unverified','Only a verified destination can be activated');
  assert(same(await identity(root,cfg,opened),m.source),'source_changed','Source changed since export');
  assert(!git(m.target_instance,['status','--porcelain','--untracked-files=all']).trim(),'migration_corrupt','Staging instance has local changes');
  assert(treeHash(m.target_instance)===m.target_tree&&git(m.target_instance,['rev-parse','HEAD']).trim()===m.target_head,'migration_corrupt','Staging instance changed');
  await verify(root,m);
  const raw=read(file(root,'chelm.runtime.json')),prior=read(authorityPath(root),{retained:[]});
  m.next={...raw,memory:selected(m.target),instance:{...raw.instance,path:m.target_instance}};
  const retained=[...(prior.retained??[])];
  if(m.backup.sqlite)retained.push({database:m.backup.sqlite.database,snapshots:m.snapshots});
  m.next_authority={generation:m.id,config_identity:configIdentity(m.next),database:m.database,retained,aliases:[...(prior.aliases??[]),...m.aliases]};
  syncFiles(m.target_instance);
  m.phase='activating';save(root,m);await hooks.beforeActivation?.(m);
  return finishActivation(root,m,hooks);
}
async function finishActivation(root,m,hooks){
  // This durable intent is the recovery authority. Every boundary is replayable;
  // writes stay blocked until config AND authority agree and phase is active.
  const current=read(file(root,'chelm.runtime.json'));
  const before=read(file(m.directory,'backup/chelm.runtime.json'));
  assert([configIdentity(before),configIdentity(m.next)].includes(configIdentity(current)),'provider_changed','Runtime configuration changed during activation; preserve it for owner recovery');
  assert(treeHash(m.target_instance)===m.target_tree&&!git(m.target_instance,['status','--porcelain','--untracked-files=all']).trim(),'migration_corrupt','Staging instance changed during activation');
  await verify(root,m);
  const old=path.resolve(root,before.instance.path);
  durableWrite(path.join(old,'.git/chelm-memory-owner.json'),{root,retired_by:m.id});
  durableWrite(path.join(m.target_instance,'.git/chelm-memory-owner.json'),{root,generation:m.id});
  durableWrite(file(root,'chelm.runtime.json'),m.next);await hooks.afterConfig?.(m);
  durableWrite(authorityPath(root),m.next_authority);await hooks.afterAuthority?.(m);
  m.phase='active';delete m.error;save(root,m);closeSqliteRuntimes();
  return publicReport(m);
}
export async function memoryMigration(root,action,input={},hooks={}){
  root=safeAbs(root);
  if(action==='status'){const m=read(migrationPath(root),null);return m?publicReport(m):{status:'none',recovery};}
  return lock(root,'memory-migration '+action,async()=>{
    let m=read(migrationPath(root),null);
    try{
      if(action==='plan')return (await preflight(root,input.target)).report;
      if(action==='start'){
        assert(!m||['active','cancelled'].includes(m.phase),'migration_in_progress','Resume or cancel the pending migration');
        const {report}=await preflight(root,input.target),id=randomUUID();
        m={id,target:input.target,source:report.source,directory:file(root,'host/migrations/'+id),phase:'planned',created_at:now()};save(root,m);
        const sourceCfg=config(root);durableWrite(path.join(sourceCfg.instance.path,'.git/chelm-memory-owner.json'),{root,migration:m.id});
        return await build(root,m,hooks);
      }
      assert(m,'migration_missing','No migration is pending');
      if(action==='recover'){
        if(m.phase==='active')return publicReport(m);
        assert(m.phase==='activating','migration_unverified','Use resume to finish staging before activation');
        return await finishActivation(root,m,hooks);
      }
      if(action==='cancel'){
        assert(!['activating','active'].includes(m.phase),'reverse_migration_required','After cutover use a new verified reverse migration from current data');m.phase='cancelled';save(root,m);return publicReport(m);
      }
      if(action==='resume'){
        assert(!['activating','active','cancelled'].includes(m.phase),'migration_state','Use recover after activation intent, or start a new migration');return await build(root,m,hooks);
      }
      if(action==='verify'){assert(m.phase==='verified','migration_unverified','Resume incomplete staging');await verify(root,m);save(root,m);return publicReport(m);}
      if(action==='activate')return await activate(root,m,hooks);
      assert(false,'usage','Expected memory-migration plan|start|status|resume|verify|activate|recover|cancel');
    }catch(e){if(m&&!['active','cancelled'].includes(m.phase)){m.error={code:e.code??e.name,message:e.message,at:now()};save(root,m);}throw e;}
  });
}

function syncFiles(directory){
  const directories=[directory];
  for(const p of fs.readdirSync(directory,{recursive:true})){
    const f=safeAbs(path.join(directory,p)),stat=fs.lstatSync(f);
    if(stat.isDirectory()){directories.push(f);continue;}
    if(!stat.isFile())continue;
    // Windows FlushFileBuffers needs a writable handle. Copied Git objects can
    // be read-only; change only this isolated copy's mode, then restore it.
    const readonly=!(stat.mode&0o200);let fd;
    try{if(readonly)fs.chmodSync(f,stat.mode|0o200);fd=fs.openSync(f,'r+');fs.fsyncSync(fd);}
    finally{if(fd!==undefined)fs.closeSync(fd);if(readonly)fs.chmodSync(f,stat.mode);}
  }
  for(const dir of directories.reverse()){
    let fd;try{fd=fs.openSync(dir,'r');fs.fsyncSync(fd);}
    catch(e){if(!['EINVAL','EPERM','EACCES','EISDIR','ENOTSUP'].includes(e.code))throw e;}
    finally{if(fd!==undefined)fs.closeSync(fd);}
  }
}
