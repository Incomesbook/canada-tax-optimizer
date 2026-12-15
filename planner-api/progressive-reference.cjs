'use strict';
// Source-format conversion only. No tax formula, deduction or eligibility inference.
const crypto=require('node:crypto');
const regions=['AB','BC','MB','NB','NL','NS','NT','NU','ON','PE','SK','YT'];
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function projectProgressive(raw,manifest){
 const d=JSON.parse(raw),m=manifest.sources?.['CRA-PROGRESSIVE'],checked=manifest.checkedUtc;
 const sha=crypto.createHash('sha256').update(raw).digest('hex');
 const years=d.activeYears,bandFormat='loCAD,hiCAD,federalBP,regionalBP,federalCentBP,regionalCentBP';
 const exclusions=['QC regional scale','credits','deductions','contributions','surtaxes','premiums','eligibility','final liability'];
 if(!m||m.data?.sha256!==sha||m.data.bytes!==raw.length||!Array.isArray(d.rows)||d.rows.length<1||d.rows.length>20000||m.count!==d.rows.length||manifest.errors?.['CRA-PROGRESSIVE']||!Number.isFinite(Date.parse(checked))||!/^[a-f0-9]{64}$/.test(m.sourceSha256)||d.kind!=='CRA-PROGRESSIVE'||m.kind!==d.kind||d.scope!=='personal-before-credits-v1'||m.scope!==d.scope||typeof d.source!=='string'||!d.source.startsWith('https://www.canada.ca/')||d.source!==m.source||d.bandFormat!==bandFormat||m.bandFormat!==bandFormat||!Array.isArray(d.exclusions)||d.exclusions.some(x=>typeof x!=='string')||new Set(d.exclusions).size!==d.exclusions.length||!exclusions.every(x=>d.exclusions.includes(x))||!same(d.exclusions,m.exclusions))throw Error('progressive source identity');
 if(!Array.isArray(years)||years.length<2||!years.every((y,i)=>Number.isInteger(y)&&y>=1900&&y<=9999&&(!i||y===years[i-1]+1))||!same(years,m.activeYears))throw Error('progressive active years');
 const active=new Set(years),observed=new Set(years),by=new Map(),seen=new Set(),scope='statutory-bracket-component-before-credits-and-adjustments';
 for(const r of d.rows){
  if(!r||!Number.isInteger(r.year)||r.year<1900||r.year>years.at(-1)||!regions.includes(r.code)||r.namespace!=='CRA:T4127'||r.table!==String(r.year)||typeof r.title!=='string'||!r.title||r.source!==d.source||r.scope!==d.scope||(Object.hasOwn(r,'archived')?r.archived:false)!==(r.year<years[0])||!Array.isArray(r.bands)||r.bands.length<2||r.bands.length>64||seen.has(r.year+'|'+r.code))throw Error('progressive row identity');
  seen.add(r.year+'|'+r.code);observed.add(r.year);
  let lo=0,f=0,p=0,prevF=0,prevP=0;
  for(const [i,b] of r.bands.entries()){
   if(!Array.isArray(b)||b.length!==6||!Number.isSafeInteger(b[0])||b[0]!==lo||!(b[1]===null?i===r.bands.length-1:Number.isSafeInteger(b[1])&&b[1]>lo&&i<r.bands.length-1)||![b[2],b[3]].every(x=>Number.isInteger(x)&&x>0&&x<10000)||b[2]<prevF||b[3]<prevP||!Number.isSafeInteger(b[4])||!Number.isSafeInteger(b[5])||b[4]!==f||b[5]!==p)throw Error('progressive band integrity');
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
 if(seen.size!==observed.size*regions.length||by.size!==observed.size*(regions.length+1)||observed.size!==years.at(-1)-Math.min(...observed)+1)throw Error('incomplete progressive source coverage');
 // Archived rows are validated above but never inherit the active source's freshness.
 return {schema:1,production_eligible:false,complete:false,scope:'reference-only-before-credits-and-adjustments',sourceArtifactSha256:sha,missingRegions:['QC'],exclusions:d.exclusions,coverage:{years,regionalGroups:years.length*regions.length,federalGroups:years.length},sources:{'CRA-TAX-BRACKETS':{status:'ok',url:d.source,checked,sha256:m.sourceSha256,reference_only:true}},rows:[...by.values()].filter(rs=>active.has(rs[0].year)).flat()};
}
module.exports={projectProgressive};
