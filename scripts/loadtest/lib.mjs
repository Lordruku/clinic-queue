import http from 'node:http';
import WebSocket from 'ws';
import {performance} from 'node:perf_hooks';
import {randomUUID} from 'node:crypto';
export const base='http://127.0.0.1:3070';
export const sleep=ms=>new Promise(r=>setTimeout(r,ms));
export const key=()=>randomUUID();
export const samples=[];
export let phase='functional';
export function setPhase(p){phase=p;}
export async function req(path,{method='GET',body,user,idem,ip,headers={}}={}){
 const h={...headers}; if(body!==undefined)h['content-type']='application/json'; if(user){h.cookie=user.cookie;h['x-csrf-token']=user.csrf;} if(idem)h['idempotency-key']=idem;
 const start=performance.now(); let status,data,cookie;
 if(ip){({status,data,cookie}=await new Promise((resolve,reject)=>{const r=http.request(base+path,{method,headers:h,localAddress:ip},s=>{let raw='';s.on('data',b=>raw+=b);s.on('end',()=>{let d;try{d=JSON.parse(raw);}catch{d=raw;}resolve({status:s.statusCode,data:d,cookie:s.headers['set-cookie']?.[0]});});});r.on('error',reject);r.setTimeout(15000,()=>r.destroy(new Error('timeout')));r.end(body===undefined?undefined:JSON.stringify(body));}));}
 else{const r=await fetch(base+path,{method,headers:h,body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(15000)});status=r.status;cookie=r.headers.get('set-cookie');const raw=await r.text();try{data=JSON.parse(raw);}catch{data=raw;}}
 const ms=performance.now()-start;samples.push({phase,path:path.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g,':id').split('?')[0],method,status,ms});return {status,data,cookie};
}
export async function login(login,password){const r=await req('/api/auth/login',{method:'POST',body:{login,password}});if(r.status!==200)throw Error(JSON.stringify(r));return {cookie:r.cookie.split(';')[0],csrf:r.data.csrfToken,user:r.data.user};}
export function flatten(nodes){return nodes.flatMap(n=>[n,...flatten(n.children??[])]);}
export async function socket(panel,user,lastEventId){const messages=[];const ws=new WebSocket(base.replace('http','ws')+'/ws',{headers:user?{Cookie:user.cookie}:{}});await new Promise((resolve,reject)=>{ws.on('error',reject);ws.on('open',()=>ws.send(JSON.stringify({type:'subscribe',panel,lastEventId})));ws.on('message',raw=>{const m=JSON.parse(raw);messages.push(m);if(m.type==='state.snapshot')resolve();});setTimeout(()=>reject(Error('WS snapshot timeout')),5000).unref();});return {ws,messages};}
export function percentiles(values){const a=[...values].sort((a,b)=>a-b);const p=q=>a[Math.max(0,Math.ceil(q*a.length)-1)]??0;return {n:a.length,p50:p(.5),p95:p(.95),p99:p(.99)};}
