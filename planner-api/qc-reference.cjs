'use strict';
// Merge reviewed public Quebec brackets only when current feed agrees.
// No inference of rates from thresholds or tax credits, no liability calculation.
const crypto=require('node:crypto');
const digest=b=>crypto.createHash('sha256').update(b).digest('hex');
const shaJson=x=>digest(Buffer.from(JSON.stringify(x)));
const equal=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function readDetails(client,name,raw){
 const s=client.open_sources?.[name],d=client.detail_index?.[name];
 if(s?.status!=='ok'||s.production_eligible!==false||!Number.isFinite(Date.parse(s.checked))||!/^[a-f0-9]{64}$/.test(s.sha256||'')||!Array.isArray(d?.pages)||d.pages.length!==1)throw Error('missing tax detail '+name);
 const p=d.pages[0];
 if(p.path!=='tax_details/'+name+'/0.json'||p.offset!==0||p.count!==d.total||!Buffer.isBuffer(raw)||p.bytes!==raw.length||p.sha256!==digest(raw))throw Error('tax detail integrity '+name);
 const rows=JSON.parse(raw);
 if(!Array.isArray(rows)||rows.length!==d.total)throw Error('tax detail coverage '+name);
 return {rows,source:s.source,sourceSha256:s.sha256,checked:s.checked,path:p.path,sha256:p.sha256,bytes:p.bytes};
}
function canonicalBand(r){
 if(!Number.isSafeInteger(r.lower_CAD)||r.lower_CAD<0||r.upper_CAD!==null&&(!Number.isSafeInteger(r.upper_CAD)||r.upper_CAD<=r.lower_CAD)||typeof r.rate!=='string'||!/^0\.\d{1,6}$/.test(r.rate)||!(Number(r.rate)>0&&Number(r.rate)<1))throw Error('invalid reviewed bracket');
 return [String(r.lower_CAD),r.upper_CAD===null?null:String(r.upper_CAD),r.rate.replace(/0+$/,'')];
}
function mergeReviewedQC(base,reviewedRaw,client,details){
 const review=JSON.parse(reviewedRaw);
 if(review.schema!=='canada-planner-qc-reviewed-brackets/v1'||review.production_eligible!==false||!Array.isArray(review.rows)||!equal(base.missingRegions,['QC']))throw Error('QC review scope');
 const years=base.coverage.years,sourceKeys=['QC-TAX-BRACKETS','QC-EMPLOYER-CHANGES'];
 if(!equal(Object.keys(review.sources||{}).sort(),sourceKeys.slice().sort()))throw Error('QC review sources');
 for(const s of Object.values(review.sources))if(s.status!=='ok'||!s.url.startsWith('https://www.revenuquebec.ca/')||!Number.isFinite(Date.parse(s.checked))||!/^[a-f0-9]{64}$/.test(s.sha256))throw Error('QC review source identity');
 if(review.sources['QC-EMPLOYER-CHANGES'].publication_status!=='published')throw Error('QC publication not established');
 const threshold=readDetails(client,'qc_finance_thresholds',details.qc_finance_thresholds),cross=readDetails(client,'bracket_crosscheck',details.bracket_crosscheck);
 if(!threshold.source.startsWith('https://cdn-contenu.quebec.ca/')||threshold.rows.length!==years.length||cross.rows.length!==(14*years.length))throw Error('QC detail scope');
 const qc=review.rows;
 if(qc.length!==years.length*4)throw Error('QC bracket count');
 for(const year of years){
  const rs=qc.filter(r=>r.year===year),s=review.sources[year===years[0]?sourceKeys[0]:sourceKeys[1]],t=threshold.rows.find(r=>r.year===year&&r.region==='QC');
  if(rs.length!==4||!t||t.production_eligible!==false||t.source!==threshold.source||t.source_sha256!==threshold.sourceSha256||!equal(t.thresholds_CAD,rs.slice(0,-1).map(r=>r.upper_CAD)))throw Error('QC official threshold mismatch; review required');
  let lower=0,rate=0;
  for(const [i,r] of rs.entries()){
   canonicalBand(r);
   if(r.region!=='QC'||r.scope!=='statutory-bracket-component-before-credits-and-adjustments'||r.source!==s.url||r.lower_CAD!==lower||(r.upper_CAD===null)!==(i===rs.length-1)||Number(r.rate)<=rate)throw Error('QC review bracket continuity');
   lower=r.upper_CAD;rate=Number(r.rate);
  }
 }
 const rows=[...base.rows,...qc],groups=new Map(),fingerprints=new Map();
 for(const r of rows){const k=r.year+'|'+r.region;if(!groups.has(k))groups.set(k,[]);groups.get(k).push(r);}
 for(const r of cross.rows){const k=r.year+'|'+r.region;if(fingerprints.has(k))throw Error('duplicate cross-check group');fingerprints.set(k,r);}
 if(groups.size!==28||groups.size!==fingerprints.size)throw Error('cross-check coverage');
 for(const [k,rs] of groups){
  const r=fingerprints.get(k),bands=rs.map(canonicalBand);
  if(!r||r.bands!==bands.length||r.fingerprint!==shaJson(bands)||r.threshold_fingerprint!==shaJson(rs.filter(b=>b.upper_CAD!==null).map(b=>b.upper_CAD)))throw Error('bracket cross-check mismatch '+k+'; review required');
 }
 return {...base,missingRegions:[],craExclusions:base.exclusions,exclusions:base.exclusions.filter(x=>x!=='QC regional scale'),coverage:{...base.coverage,regionalGroups:26},sources:{...base.sources,...review.sources},rows,reviewedQc:{scope:review.scope,sha256:digest(reviewedRaw),thresholdDetail:{path:threshold.path,sha256:threshold.sha256,bytes:threshold.bytes,source:threshold.source,sourceSha256:threshold.sourceSha256,checked:threshold.checked},automaticRateRefresh:false},bracketCrosscheck:{groups:28,matched:28,source:cross.source,sourceSha256:cross.sourceSha256,checked:cross.checked,path:cross.path,sha256:cross.sha256,bytes:cross.bytes,authority:'secondary numerical fingerprints only'}};
}
module.exports={mergeReviewedQC};
