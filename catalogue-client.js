/* Public feed: JSON only, no remote executable code. */
(function(global){
 'use strict';
 const BASE='https://raw.githubusercontent.com/Incomesbook/canada-tax-optimizer/main/';
 const INDEX='catalogues/manifest.json';
 const enc=new TextDecoder();
 async function fetchBytes(path){
   if(!/^catalogues\/[a-zA-Z0-9_.\/-]+\.json$/.test(path)||path.includes('..'))throw Error('Invalid catalogue path');
   const r=await fetch(BASE+path,{cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(20000)});
   if(!r.ok)throw Error('HTTP '+r.status+' '+path);
   const b=await r.arrayBuffer();if(!b.byteLength||b.byteLength>20000000)throw Error('Invalid size');
   return b;
 }
 async function read(meta){
   if(!meta||!/^[a-f0-9]{64}$/.test(meta.sha256))throw Error('Missing digest');
   const b=await fetchBytes(meta.path);
   const digest=[...new Uint8Array(await crypto.subtle.digest('SHA-256',b))].map(x=>x.toString(16).padStart(2,'0')).join('');
   if(digest!==meta.sha256||b.byteLength!==meta.bytes)throw Error('Catalogue digest mismatch');
   return JSON.parse(enc.decode(b));
 }
 function validate(m){
   if(m.schema!==1||!m.sources||!m.checkedUtc)throw Error('Invalid manifest');
   return m;
 }
 async function load(){
   const manifest=validate(JSON.parse(enc.decode(await fetchBytes(INDEX))));
   const sources={},errors={...manifest.errors};
   await Promise.all(Object.entries(manifest.sources).map(async ([k,s])=>{
     try {
       const x=await read(s.structure||s.data);
       if(s.structure){
         if(x.kind!==k||x.version!==s.version||!Array.isArray(x.nodes)||x.nodes.length!==s.count)throw Error('Structure identity');
         const keys=new Set(x.nodes.map(n=>n[0]+'|'+n[2]));
         if(keys.size!==x.nodes.length||x.nodes.some(n=>n[0]>1&&!keys.has((n[0]-1)+'|'+n[3])))throw Error('Tree integrity');
       }else if(!Array.isArray(x.rows)||x.rows.length!==s.count)throw Error('Code rows count');
       sources[k]=x;
     }catch(e){errors[k]=String(e.message||e)}
   }));
   return {manifest,sources,errors};
 }
 function tree(nodes){
   const groups=new Map();for(const n of nodes){const k=n[0]+'|'+n[3];if(!groups.has(k))groups.set(k,[]);groups.get(k).push(n)}
   return {children:(level,parent='')=>groups.get(level+'|'+parent)||[],nodes};
 }
 function fill(select,rows,placeholder='— Select —'){
   select.replaceChildren(new Option(placeholder,''));
   for(const [v,t] of rows)select.add(new Option(t,v));
 }
 function cascade(host,kind,data){
   const t=tree(data.nodes);host.replaceChildren();const title=document.createElement('strong');title.textContent=kind+' · '+data.version+' · '+data.nodes.length;host.append(title);
   const fields=[],info=document.createElement('p');info.className='note';
   const names=kind==='NOC'?['Broad category','Major group','Sub-major group','Minor group','Unit group']:['Sector','Subsector','Industry group','Industry','Canadian industry'];
   for(let i=0;i<5;i++){const l=document.createElement('label');l.textContent=names[i];const s=document.createElement('select');s.setAttribute('aria-label',kind+' '+names[i]);l.append(s);host.append(l);fields.push(s)}
   host.append(info);
   function render(from){for(let i=from;i<5;i++){const p=i?fields[i-1].value:'';fill(fields[i],i&&!p?[]:t.children(i+1,p).map(n=>[n[2],n[2]+' · '+n[4]]));fields[i].disabled=i>0&&!p}const deepest=[...fields].reverse().find(x=>x.value);const n=deepest&&data.nodes.find(n=>n[0]===fields.indexOf(deepest)+1&&n[2]===deepest.value);info.textContent=n?n[2]+' · '+n[5]:''}
   fields.forEach((s,i)=>s.addEventListener('change',()=>render(i+1)));render(0);
   return fields;
 }
 global.CanadaCatalogue={load,read,tree,fill,cascade};
})(window);
