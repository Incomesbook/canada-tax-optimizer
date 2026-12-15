'use strict';
// Source-format conversion only. No tax formula, deduction or eligibility inference.
const crypto=require('node:crypto');
const regions=['AB','BC','MB','NB','NL','NS','NT','NU','ON','PE','SK','YT'];
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function projectProgressive(raw,manifest){
 const d=JSON.parse(raw),m=manifest.sources?.['CRA-PROGRESSIVE'],checked=manifest.checkedUtc;
 const sha=crypto.createHash('sha256').update(raw).digest('hex');
 if(!m||m.data?.sha256!==sha||m.data.bytes!==raw.length||m.count!==24||manifest.errors?.['CRA-PROGRESSIVE']||!Number.isFinite(Date.parse(checked))||!/^[a-f0-9]{64}$/.test(m.sourceSha256)||d.kind!=='CRA-PROGRESSIVE'||d.scope!=='personal-before-credits-v1'||d.source!==m.source||!same(d.activeYears,[2026,2027])||d.rows?.length!==24)throw Error('progressive source identity');
 const by=new Map(),seen=new Set(),scope='statutory-bracket-component-before-credits-and-adjustments';
 for(const r of d.rows){
  if(!d.activeYears.includes(r.year)||!regions.includes(r.code)||r.source!==d.source||r.scope!==d.scope||!Array.isArray(r.bands)||!r.bands.length||seen.has(r.year+'|'+r.code))throw Error('progressive row identity');
  seen.add(r.year+'|'+r.code);
  let lo=0,f=0,p=0,prevF=0,prevP=0;
  for(const [i,b] of r.bands.entries()){
   if(!Array.isArray(b)||b.length!==6||b[0]!==lo||!(b[1]===null?i===r.bands.length-1:Number.isSafeInteger(b[1])&&b[1]>lo&&i<r.bands.length-1)||![b[2],b[3]].every(x=>Number.isInteger(x)&&x>0&&x<10000)||b[2]<prevF||b[3]<prevP||b[4]!==f||b[5]!==p)throw Error('progressive band integrity');
   prevF=b[2];prevP=b[3];
   if(b[1]!==null){f+=(b[1]-lo)*100*b[2];p+=(b[1]-lo)*100*b[3];lo=b[1];}
  }
  for(const [region,idx] of [['FED',2],[r.code,3]]){
   const bands=[];
   for(const b of r.bands){
    const last=bands.at(-1),rate=(b[idx]/10000).toFixed(4);
    if(last?.rate===rate)last.upper_CAD=b[1];
    else bands.push({year:r.year,region,lower_CAD:b[0],upper_CAD:b[1],rate,scope,table:r.title,source:d.source});
   }
   const key=r.year+'|'+region,previous=by.get(key);
   if(previous&&!same(previous.map(({table,...x})=>x),bands.map(({table,...x})=>x)))throw Error('federal scale conflict');
   if(!previous)by.set(key,bands);
  }
 }
 if(seen.size!==24||by.size!==26)throw Error('incomplete progressive source coverage');
 return {schema:1,production_eligible:false,complete:false,scope:'reference-only-before-credits-and-adjustments',sourceArtifactSha256:sha,missingRegions:['QC'],exclusions:d.exclusions,coverage:{years:d.activeYears,regionalGroups:24,federalGroups:2},sources:{'CRA-TAX-BRACKETS':{status:'ok',url:d.source,checked,sha256:m.sourceSha256,reference_only:true}},rows:[...by.values()].flat()};
}
module.exports={projectProgressive};
