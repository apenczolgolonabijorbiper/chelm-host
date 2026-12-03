import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {file,read,assert,hash,safeAbs,renameWithRetry} from './util.mjs';

export const authorityPath=root=>file(root,'host/memory-authority.json');
export const migrationPath=root=>file(root,'host/memory-migration.json');
export const configIdentity=raw=>hash(JSON.stringify({runtime_id:raw.runtime_id,memory:raw.memory??null,instance:raw.instance.path}));

// Persist contents before rename and persist the directory entry where the OS
// permits it. An interrupted write leaves the previous complete JSON document.
export function durableWrite(target,value) {
  safeAbs(target);fs.mkdirSync(path.dirname(target),{recursive:true});
  const tmp=target+'.'+randomUUID()+'.tmp';let fd;
  try {
    fd=fs.openSync(tmp,'wx',0o600);fs.writeFileSync(fd,JSON.stringify(value,null,2)+'\n');fs.fsyncSync(fd);fs.closeSync(fd);fd=undefined;
    renameWithRetry(tmp,target);
    let dir;try{dir=fs.openSync(path.dirname(target),'r');fs.fsyncSync(dir);}catch(e){if(!['EINVAL','EPERM','EACCES','EISDIR','ENOTSUP'].includes(e.code))throw e;}finally{if(dir!==undefined)fs.closeSync(dir);}
  }finally{if(fd!==undefined)fs.closeSync(fd);fs.rmSync(tmp,{force:true});}
}
export function assertAuthority(root,raw) {
  const a=read(authorityPath(root),null),pending=read(migrationPath(root),null);
  assert(!pending||!['activating','recovering'].includes(pending.phase),'migration_recovery_required','Run memory-migration recover before accessing the runtime');
  if(a)assert(a.config_identity===configIdentity(raw),'provider_activation_required','Provider/instance differs from verified authority; use memory-migration');
  else assert(raw.memory?.kind!=='sqlite','provider_activation_required','SQLite requires verified migration activation');
  return a;
}
export function assertWritable(root,command) {
  if(command.startsWith('memory-migration '))return;
  const m=read(migrationPath(root),null);
  assert(!m||['active','cancelled'].includes(m.phase),'migration_in_progress','Canonical writes are quiesced; inspect, resume, activate or cancel memory-migration',{migration_id:m?.id,phase:m?.phase});
  if(fs.existsSync(file(root,'chelm.runtime.json')))assertAuthority(root,read(file(root,'chelm.runtime.json')));
}

export function assertCurrentConfig(cfg) {
  if(!cfg._runtimeRoot)return;
  const raw=read(file(cfg._runtimeRoot,'chelm.runtime.json'));
  assertAuthority(cfg._runtimeRoot,raw);
  assert(path.resolve(cfg._runtimeRoot,raw.instance.path)===cfg.instance.path&&JSON.stringify(raw.memory??null)===JSON.stringify(cfg.memory??null),'provider_changed','Runtime provider changed while the operation waited; retry against current configuration');
}
