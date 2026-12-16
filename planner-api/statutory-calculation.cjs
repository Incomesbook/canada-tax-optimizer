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

 // Annual reference components, not payroll withholding or entitlement. Published parameters
 // are selected by year and evidence, no assumptions about the caller's legal status.
 const D8=100000000n;
 const decimal=(s,places)=>{if(typeof s!=='string'||!/^\d+(?:\.\d{1,8})?$/.test(s))throw Error('parameter-format');const [a,b='']=s.split('.');if(b.length>places&&/[1-9]/.test(b.slice(places)))throw Error('parameter-precision');return BigInt(a)*10n**BigInt(places)+BigInt(b.slice(0,places).padEnd(places,'0')||'0');};
 const half=(n,d)=>(n+d/2n)/d;
 function reviewedPersonalRow(ref,kind,year,region,key,now){
  if(ref?.schema!==1||ref.complete!==false||ref.production_eligible!==false||ref.actual_tax_CAD!==null||!Array.isArray(ref.rows)||!Number.isFinite(now))throw Error('reference-unavailable');
  const s=ref.sources?.[key],t=Date.parse(s?.checked);
  if(s?.status!=='ok'||!s.url?.startsWith('https://www.canada.ca/')||!/^[a-f0-9]{64}$/.test(s.sha256||'')||!Number.isFinite(t)||now-t< -10000||now-t>604800000)throw Error('source-unavailable');
  const rr=ref.rows.filter(r=>r.kind===kind&&r.year===year&&r.region===region&&(kind!=='personal-credit-parameters'||r.edition_year===year));
  if(rr.length!==1||rr[0].source!==s.url||rr[0].production_eligible===true||rr[0].complete===true)throw Error('row-identity');
  return {row:rr[0],source:{key,url:s.url,checked:s.checked,sha256:s.sha256}};
 }
 function quoteAnnualPension({reference,year,region,earningsCents,profile,now=Date.now()}={}){
  const out={status:'unavailable',reason:'invalid-input',actualTaxCAD:null,actualContributionCAD:null,complete:false,production_eligible:false,components:null};
  if(![2026,2027].includes(year)||!['QC','CA-ex-QC'].includes(region)||!['employee','self-employed'].includes(profile)||!money(earningsCents))return out;
  try{
   const {row,source}=reviewedPersonalRow(reference,'payroll-contributions',year,region,'CRA-PAYROLL-CONTRIBUTIONS',now);
   if(row.scope!=='CRA published payroll parameters, not personal eligibility or proof of enacted status'||row.production_eligible!==false)throw Error('row-scope');
   const p=row.parameters,amt=k=>decimal(p[k],2),rate=k=>decimal(p[k],8),ym=amt('YMPE'),ya=amt('YAMPE'),ex=amt('basic_exemption'),a=rate('pension_base_rate'),b=rate('pension_first_rate'),c=rate('pension_second_rate');
   if(!(ym>ex&&ya>ym&&ya<=MAX&&a>0n&&b>0n&&c>0n&&a+b<D8/2n&&c<D8/2n)||a+b!==rate('pension_rate')||half((ym-ex)*a,D8)!==amt('pension_base_max')||half((ym-ex)*b,D8)!==amt('pension_first_max')||half((ya-ym)*c,D8)!==amt('pension_second_max')||amt('pension_base_max')+amt('pension_first_max')!==amt('pension_max'))throw Error('parameter-inconsistency');
   const x=BigInt(earningsCents),min=(a,b)=>a<b?a:b,pos=x=>x>0n?x:0n,first=pos(min(x,ym)-ex),second=pos(min(x,ya)-ym),mult=profile==='employee'?1n:2n;
   // CRA 5000-S8 E(25) Part 4 lines 10-17; 5005-S8 E(25) Part 3 lines 10-15.
   // Reuse the same rounded half-base for the deduction, not a balancing remainder.
   const base=half(first*a*mult,D8),enhanced1=half(first*b*mult,D8),enhanced2=half(second*c*mult,D8),credit=mult===1n?base:half(base,2n),deduction=(mult===1n?0n:credit)+enhanced1+enhanced2,payable=base+enhanced1+enhanced2;
   return {...out,status:'conditional',reason:'single-full-year-pensionable-profile-not-return-or-payroll',year,region,profile,earningsCents,components:{baseCents:Number(base),firstAdditionalCents:Number(enhanced1),secondAdditionalCents:Number(enhanced2),payableCents:Number(payable),creditBaseCents:Number(credit),deductionCents:Number(deduction),roundingResidualCents:Number(credit+deduction-payable)},method:profile==='self-employed'?'2025-Schedule-8-order-with-reviewed-year-parameters; half-up cent convention; final return not verified':'annual-required-contribution-reference-not-T4-reconciliation',source};
  }catch(e){return {...out,reason:e.message};}
 }
 function quoteFederalBpa({reference,year,assumedNetIncomeCents,now=Date.now()}={}){
  const out={status:'unavailable',reason:'invalid-input',baseCents:null,actualCreditCAD:null,complete:false,production_eligible:false};
  if(![2026,2027].includes(year)||!money(assumedNetIncomeCents))return out;
  try{
   const {row,source}=reviewedPersonalRow(reference,'personal-credit-parameters',year,'FED',year===2026?'CRA-PERSONAL-CREDITS-2026':'CRA-PERSONAL-CREDITS',now);
   if(row.scope!=='published-personal-credit-parameters-not-eligibility')throw Error('row-scope');
   const p=row.parameters,amt=k=>decimal(p[k],2),max=amt('bpa_max'),min=amt('bpa_min'),lo=amt('bpa_phase_start'),hi=amt('bpa_phase_end'),x=BigInt(assumedNetIncomeCents);
   if(!(max>=min&&min>0n&&hi>lo&&hi<=MAX))throw Error('parameter-inconsistency');
   const base=x<=lo?max:x>=hi?min:half(max*(hi-lo)-(x-lo)*(max-min),hi-lo);
   return {...out,status:'conditional',reason:'federal-bpa-base-not-credit-entitlement',year,assumedNetIncomeCents,baseCents:Number(base),source};
  }catch(e){return {...out,reason:e.message};}
 }

const {routePartIResidence,quoteSection114Base,buildResidenceConditionGraph,evaluateResidenceSelection}=require('./tax-residence-route.cjs');
const {assessSojourner250}=require('./tax-sojourner-rule.cjs');
const {evaluateSpecialDeeming250}=require('./tax-special-deeming.cjs');
const assessSpecialDeeming250=input=>evaluateSpecialDeeming250(input,quoteFederalBpa);
const {reconcileIndividualResidence250}=require('./tax-residence-timeline.cjs');
module.exports={quoteStatutoryBrackets,quoteAnnualPension,quoteFederalBpa,routePartIResidence,quoteSection114Base,assessSojourner250,assessSpecialDeeming250,reconcileIndividualResidence250,buildResidenceConditionGraph,evaluateResidenceSelection};
