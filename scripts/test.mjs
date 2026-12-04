import {build} from 'esbuild';
import {spawnSync} from 'node:child_process';
import {mkdirSync} from 'node:fs';
mkdirSync('outputs',{recursive:true});
await build({entryPoints:['tests/core.test.ts'],bundle:true,platform:'node',format:'esm',outfile:'outputs/core.test.mjs'});
await build({entryPoints:['tests/cache.test.mjs'],bundle:true,platform:'node',format:'esm',outfile:'outputs/cache.test.mjs',plugins:[{name:'test-bindings',setup(b){b.onResolve({filter:/^cloudflare:workers$/},()=>({path:'env',namespace:'test'}));b.onLoad({filter:/.*/,namespace:'test'},()=>({contents:'export const env={};',loader:'js'}));}}]});
const result=spawnSync(process.execPath,['--test','outputs/core.test.mjs','outputs/cache.test.mjs'],{stdio:'inherit'});process.exit(result.status??1);
