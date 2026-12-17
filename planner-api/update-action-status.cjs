'use strict';
// One explicit checkpoint; no fabricated status, no automatic background claims.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),cp=require('node:child_process');
const root=path.resolve(__dirname,'..'),p=path.join(__dirname,'tax-research-backlog.json'),md=path.join(root,'Карта действий.md'),{render,validateHierarchy}=require('./render-action-map.cjs');
function apply(b,{number,status,note,active=[],state='checkpoint',evidence}){
 assert(['verified','partial','open','deferred'].includes(status),'status');assert(typeof note==='string'&&note.trim(),'note');
 const c=b.project_coordination,ids=new Map();const scan=n=>{ids.set(n.number,n);(n.children||[]).forEach(scan)};c.master_actions.forEach(scan);
 const leaf=ids.get(number);assert(leaf&&!leaf.children,'exact leaf required');assert(Array.isArray(active)&&new Set(active).size===active.length&&active.every(x=>ids.has(x)),'active IDs');
 assert(['checkpoint','in-progress','blocked','complete'].includes(state),'work state');
 assert(state!=='complete'||c.master_actions.every(a=>a.status==='verified'),'formal gates not accepted');
 assert(typeof evidence==='string'&&evidence.trim(),'specific evidence or remaining acceptance required');
 leaf.status=status;leaf.evidence_or_acceptance=evidence;c.current_work={state,active,note,updated_at:new Date().toISOString(),last_changed:number};
 validateHierarchy(c.master_actions);return b;
}
if(require.main===module){
 const argv=process.argv.slice(2);assert(argv.length===1,'usage: node planner-api/update-action-status.cjs checkpoint.json');
 const req=JSON.parse(fs.readFileSync(argv[0],'utf8')),before=fs.readFileSync(p),beforeMd=fs.readFileSync(md);
 const next=apply(JSON.parse(before),req),temp=p+'.tmp-'+process.pid,tmpMd=md+'.tmp-'+process.pid;
 try{
  assert(fs.readFileSync(p).equals(before),'concurrent writer');fs.writeFileSync(temp,JSON.stringify(next,null,2)+'\n',{flag:'wx'});fs.renameSync(temp,p);
  const text=render();fs.writeFileSync(tmpMd,text,{flag:'wx'});fs.renameSync(tmpMd,md);
  cp.execFileSync(process.execPath,['--test',path.join(__dirname,'tax-dependency-validation.test.cjs')],{cwd:root,stdio:'inherit'});
  console.log('Checkpoint validated; publish only the reviewed JSON and generated view by normal non-force Git commit/push; verify remote HEAD.');
 }catch(e){fs.writeFileSync(p,before);fs.writeFileSync(md,beforeMd);throw e;}finally{for(const x of [temp,tmpMd])if(fs.existsSync(x))fs.unlinkSync(x)}
}
module.exports={apply};
