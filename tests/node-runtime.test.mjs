import test from './scenario.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {source,harness} from './helpers.mjs';

test('Chelm init, submit, index, verify and read run without Python or Node launchers on PATH',t=>{
  const base=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'chelm-node-only-')));t.after(()=>fs.rmSync(base,{recursive:true,force:true,maxRetries:10,retryDelay:100}));
  const root=path.join(base,'runtime'),empty=path.join(base,'empty-path');fs.mkdirSync(empty);
  const located=spawnSync(process.platform==='win32'?'where.exe':'which',['git'],{encoding:'utf8'});assert.equal(located.status,0,located.stderr);const git=located.stdout.trim().split(/\r?\n/)[0];
  const env={...process.env,PATH:empty,GOLEM_PYTHON:'unavailable-python'};
  function call(args,input){const r=spawnSync(process.execPath,[path.join(source,'bin/chelm.mjs'),...args],{env,encoding:'utf8',input:input?JSON.stringify(input):undefined,timeout:60000});assert.equal(r.status,0,r.stdout+r.stderr);const v=JSON.parse(r.stdout);assert.equal(v.ok,true,JSON.stringify(v));return v;}
  call(['init','--runtime',root,'--harness',harness,'--git',git]);
  const cfg=JSON.parse(fs.readFileSync(path.join(root,'chelm.runtime.json')));assert.equal(Object.hasOwn(cfg.harness,'python'),false);
  call(['submit','--runtime',root,'--input','-'],{subject_id:'NODE-ONLY',groups:[{kind:'record',lines:['Synthetic Node-only source.']}]});
  assert.equal(fs.readdirSync(path.join(root,'instance/evidence')).filter(p=>p.endsWith('.json')).length,1);
  call(['index','--runtime',root]);call(['read','summary','--runtime',root]);
  if(fs.existsSync(path.join(source,'RELEASE.json')))call(['verify','--runtime',root]);
});
