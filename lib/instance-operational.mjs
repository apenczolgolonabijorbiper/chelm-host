import fs from 'node:fs';
import {file,git} from './util.mjs';

// Legacy empty markers and Node per-contender registers are operational state.
export const indexerLock='.golem-indexer.lock';
export function emptyIndexerLock(instance) {
  const p=file(instance,indexerLock);
  if(!fs.existsSync(p))return false;
  const s=fs.lstatSync(p);
  return s.isFile()&&s.nlink===1&&s.size===0;
}
function nodeIndexerRegister(instance,relative){
  if(!/^\.golem-indexer-locks\/[1-9][0-9]*-[a-f0-9-]{36}$/.test(relative))return false;
  const p=file(instance,relative),directory=file(instance,'.golem-indexer-locks');
  if(fs.lstatSync(directory).isSymbolicLink())return false;
  const s=fs.lstatSync(p);if(!s.isFile()||s.nlink!==1||s.size>128)return false;
  return /^(?:[1-9][0-9]*\n)?$/.test(fs.readFileSync(p,'utf8'));
}
export function instanceDrafts(instance) {
  return git(instance,['status','--porcelain=v1','-z','--untracked-files=all']).split('\0')
    .filter(row=>row&&!((row==='?? '+indexerLock&&emptyIndexerLock(instance))||(row.startsWith('?? ')&&nodeIndexerRegister(instance,row.slice(3)))));
}
