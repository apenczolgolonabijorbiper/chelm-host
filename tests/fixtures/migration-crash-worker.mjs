import {memoryMigration} from '../../lib/memory-migration.mjs';
const [root,action,point]=process.argv.slice(2);
await memoryMigration(root,action,action==='start'?{target:'sqlite'}:{},{[point](){process.exit(73);}});
throw Error('Crash boundary was not reached');
