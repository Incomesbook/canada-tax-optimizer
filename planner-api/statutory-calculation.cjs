'use strict';
// Standalone public statutory arithmetic. All inputs are explicit synthetic or caller-supplied
// taxable amounts, not income classifications, deduction eligibility, or personal liability.
const regions=new Set('AB BC MB NB NL NS NT NU ON PE QC SK YT'.split(' '));
const scope='statutory-bracket-component-before-credits-and-adjustments';
const D=10000n,MAX=100000000000n;
const money=x=>Number.isSafeInteger(x)&&x>=0&&BigInt(x)<=MAX;
const bp=s=>typeof s==='string'&&/^0(?:\.\d{1,4})?$/.test(s)?BigInt((s.split('.')[1]||'').padEnd(4,'0')):null;
const round=n=>Number((n+D/2n)/D);
function compile(reference,year,region,now){
 const rows=reference.rows.filter(r=>r.year===year&&r.region===region).sort((a,b)=>a.lower_CAD-b.lower_CAD);
 if(!rows.length)throw Error('missing-band');
 const key=region==='QC'?(year===reference.coverage.years[0]?'QC-TAX-BRACKETS':'QC-EMPLOYER-CHANGES'):'CRA-TAX-BRACKETS';
 const s=reference.sources[key],t=Date.parse(s?.checked);
 if(!s||s.status!=='ok'||!/^https:\/\//.test(s.url)||!/^[a-f0-9]{64}$/.test(s.sha256)||!Number.isFinite(t)||now-t< -10000||now-t>604800000||key==='QC-EMPLOYER-CHANGES'&&s.publication_status!=='published')throw Error('source-unavailable');
 let next=0,previous=-1n;
 const bands=rows.map((r,i)=>{
  const rate=bp(r.rate),last=i===rows.length-1;
  if(!Number.isSafeInteger(r.lower_CAD)||r.lower_CAD!==next||r.scope!==scope||r.source!==s.url||rate===null||rate<previous||last!==(r.upper_CAD===null)||!last&&(!Number.isSafeInteger(r.upper_CAD)||r.upper_CAD<=next))throw Error('band-integrity');
  const b={lo:BigInt(next)*100n,hi:last?null:BigInt(r.upper_CAD)*100n,rate};next=r.upper_CAD;previous=rate;return b;
 });
 return {bands,source:{key,url:s.url,checked:s.checked,sha256:s.sha256}};
}
function integrate(bands,start,end){
 let n=0n;for(const b of bands){const lo=start>b.lo?start:b.lo,hi=b.hi===null||end<b.hi?end:b.hi;if(hi>lo)n+=(hi-lo)*b.rate;}return n;
}
function quoteStatutoryBrackets({reference,year,region,baselineCents,incrementCents,assumedDeductionCents=0,now=Date.now()}={}){
 const out={status:'unavailable',reason:'invalid-input',year,region,production_eligible:false,complete:false,actualTaxCAD:null,actualDeductibleCAD:null,before:null,after:null,savingCents:null};
 if(!regions.has(region)||!Number.isInteger(year)||!Number.isFinite(now)||![baselineCents,incrementCents,assumedDeductionCents].every(money)||assumedDeductionCents>incrementCents||BigInt(baselineCents)+BigInt(incrementCents)>MAX)return out;
 if(reference?.schema!==1||reference.production_eligible!==false||reference.complete!==false||!Array.isArray(reference.rows)||!reference.coverage?.years?.includes(year)||reference.missingRegions?.length!==0||reference.bracketCrosscheck?.matched!==28||!reference.sources)return {...out,reason:'reference-unavailable'};
 try{
  const f=compile(reference,year,'FED',now),p=compile(reference,year,region,now),start=BigInt(baselineCents);
  const amount=inc=>{const end=start+BigInt(inc),fn=integrate(f.bands,start,end),pn=integrate(p.bands,start,end);const total=round(fn+pn),federal=round(fn),provincial=round(pn);return {taxableIncrementCents:inc,federalCents:federal,regionalCents:provincial,componentCents:total,roundingAdjustmentCents:total-federal-provincial};};
  const before=amount(incrementCents),after=amount(incrementCents-assumedDeductionCents);
  return {...out,status:'conditional',reason:'statutory-brackets-only-assumed-deduction-not-eligibility',baselineCents,incrementCents,assumedDeductionCents,before,after,savingCents:before.componentCents-after.componentCents,sources:[f.source,p.source]};
 }catch(e){return {...out,reason:e.message};}
}
module.exports={quoteStatutoryBrackets};
