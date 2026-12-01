// Separate process: abrupt exit exercises actual SQLite WAL recovery, without
// JS catch/finally or a graceful connection close.
import {pathToFileURL} from 'node:url';
import path from 'node:path';
import {createSqliteMemoryProvider} from '../../lib/sqlite-memory-provider.mjs';
const [point,database,harness,raw]=process.argv.slice(2),change=JSON.parse(raw);
const hook=()=>process.exit(73);
const host=await createSqliteMemoryProvider({database,harness,instance_id:'synthetic-instance',checkBindings:()=>true,
  hooks:point==='before'?{beforeCommit:hook}:{afterCommit:hook}});
const {createMemory}=await import(pathToFileURL(path.join(harness,'server/provider-memory.mjs')).href),m=createMemory(host.provider);
await m.publish(await m.prepare(change));
throw Error('Crash hook did not execute');
