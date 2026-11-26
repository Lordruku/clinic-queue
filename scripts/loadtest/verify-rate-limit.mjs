// Targeted fresh-instance retest after the main run; never touches a listening 3070.
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn,spawnSync} from 'node:child_process';
import {req,key,sleep,flatten,samples,percentiles,setPhase} from './lib.mjs';
const root=fileURLToPath(new URL('../../',import.meta.url));process.chdir(root);
const outDir=path.join(root,'loadtest-output');fs.mkdirSync(outDir,{recursive:true});
const npmCmd=process.platform==='win32'?'npm.cmd':'npm';
const npmOpts={encoding:'utf8',shell:process.platform==='win32'};
const free=await new Promise(resolve=>{const s=net.createServer();s.on('error',()=>resolve(false));s.listen(3070,'0.0.0.0',()=>s.close(()=>resolve(true)));});if(!free)throw Error('3070 occupied');
for(const args of [['run','build'],['test']]){const r=spawnSync(npmCmd,args,npmOpts);fs.writeFileSync(path.join(outDir,args[0]==='test'?'loadtest-tests.log':'loadtest-build.log'),(r.stdout||'')+(r.stderr||''));if(r.status)throw Error('build/test failed');}
fs.rmSync('data-load',{recursive:true,force:true});const fd=fs.openSync('.load-server.log','a');const server=spawn(process.execPath,['dist/server/main.js'],{env:{...process.env,PORT:'3070',DATA_DIR:'./data-load',BOOTSTRAP_ADMIN_PASSWORD:'LoadAdmin123'},stdio:['ignore',fd,fd]});fs.closeSync(fd);
let result;
try{for(let i=0;i<100;i++){try{if((await fetch('http://127.0.0.1:3070/health/ready')).ok)break;}catch{}await sleep(100);}const items=flatten((await req('/api/public/reasons')).data.items).filter(n=>n.nodeType==='action');if(!items.length)throw Error('No action nodes in public reasons');setPhase('rate-retest');const start=Date.now();const rs=await Promise.all(Array.from({length:300},(_,i)=>req('/api/tickets',{method:'POST',idem:key(),body:{reasonId:items[i%items.length].id},ip:'127.0.0.200'})));result={date:new Date().toISOString(),pid:server.pid,durationMs:Date.now()-start,statuses:rs.reduce((a,r)=>(a[r.status]=(a[r.status]||0)+1,a),{}),latency:percentiles(samples.filter(s=>s.phase==='rate-retest').map(s=>s.ms)),health:await req('/health/ready',{ip:'127.0.0.201'})};}
finally{server.kill('SIGTERM');await Promise.race([new Promise(r=>server.once('exit',r)),sleep(5000)]);if(server.exitCode===null){server.kill('SIGKILL');await new Promise(r=>server.once('exit',r));}fs.rmSync('data-load',{recursive:true,force:true});if(result)fs.writeFileSync(path.join(outDir,'loadtest-rate-retest.json'),JSON.stringify({...result,cleaned:true},null,2));}
console.log(JSON.stringify(result));
