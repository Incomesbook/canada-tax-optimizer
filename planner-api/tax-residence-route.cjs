'use strict';
// Candidate component for the existing statutory calculation architecture.
// Never infers residency, entitlement, or a tax liability from a user's label.
// Source text is a pinned consolidated version, not proof of application dates.
const SOURCE=Object.freeze({repository:'justicecanada/laws-lois-xml',commit:'37bd482b1bbcff2da542853f6b14c7cf5b6f836f',path:'eng/acts/I-3.3.xml',blob:'ea9e5aadd96601b3ba97ce4aa754535bbe8a008f',scope:'2026 hypothetical preview only; application provisions not fully reviewed'});
const SECTIONS=Object.freeze({
 '2':'2736f4a700d5b6086e9e315ac5ce01e08c95e0afe9158985374670d99fd1f4a6',
 '114':'4194ae6618723a4f82d2ab759a98e6bbc0d41519abc308cbf844e1f5c82a0152',
 '115':'3b1d1b40ba6623b09883a84650768302ea0dac228b1c926d8a4fd365d48e74a1',
 '250':'353b5ef5fcfa06fd03379d75b87cbb62be3baa1e79a0c059881e2aeab8c20561',
 '94':'442b21e59b39ac2502f2969971c20684f31664510c4b53e1bf9183b42e4177d5'
});
const basis=Object.freeze({
 individual:new Set(['factual-resident','ordinary-resident','deemed-250-1','deemed-250-2','nonresident','deemed-nonresident-250-5']),
 corporation:new Set(['factual-resident','deemed-250-4','nonresident','deemed-nonresident-250-5']),
 trust:new Set(['factual-resident','deemed-94-3-part-I','nonresident','deemed-nonresident-250-5'])
});
const isResident=x=>!['nonresident','deemed-nonresident-250-5'].includes(x);
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
const exactKeys=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>own(o,k));
const iso=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(Date.parse(s)).toISOString().slice(0,10)===s;
const day=s=>Date.parse(s)/86400000;
const money=x=>Number.isSafeInteger(x)&&x>=0;
const base=()=>({schema:'canada-part-I-residence-route/v1',status:'unavailable',reason:null,route:null,actualResidency:null,actualTaxCAD:null,complete:false,production_eligible:false,source:SOURCE});
const fail=reason=>({...base(),reason});
function routePartIResidence(input){
 if(!exactKeys(input,['schema','purpose','taxpayerKind','taxYear','period','classificationBasis','dayGranularitySufficient','intervals']))return fail('invalid-input-contract');
 const {taxpayerKind:k,taxYear:y,period:p,intervals:rows}=input;
 if(input.schema!=='canada-part-I-residence-facts/v1'||input.purpose!=='ITA-Part-I'||!own(basis,k)||y!==2026)return fail('purpose-kind-or-year-not-reviewed');
 const temporal=k==='individual'&&input.classificationBasis==='hypothetical-reconciled-temporal-classification';
 if((!temporal&&input.classificationBasis!=='hypothetical-final-legal-classification')||input.dayGranularitySufficient!==true)return fail('classification-or-day-precision-unresolved');
 if(!exactKeys(p,['start','endExclusive'])||!iso(p.start)||!iso(p.endExclusive)||p.start>='2027-01-01'||p.start<'2026-01-01'||p.endExclusive>'2027-01-01'||p.start>=p.endExclusive)return fail('period-not-covered');
 if(k==='individual'&&(p.start!=='2026-01-01'||p.endExclusive!=='2027-01-01'))return fail('individual-calendar-year-required');
 if(!Array.isArray(rows)||rows.length<1||rows.length>366)return fail('intervals-unresolved');
 let next=p.start,residentDays=0,nonresidentDays=0;const statuses=new Set();
 for(const r of rows){
  if(!exactKeys(r,['start','endExclusive','status','treatyReview','evidenceRef'])||!iso(r.start)||!iso(r.endExclusive)||r.start!==next||r.start>=r.endExclusive||r.endExclusive>p.endExclusive)return fail('interval-gap-overlap-order-or-boundary');
  if(!basis[k].has(r.status)||(r.status==='deemed-250-2'&&!temporal)||typeof r.evidenceRef!=='string'||!r.evidenceRef.trim()||r.evidenceRef.length>160)return fail('classification-basis-unresolved');
  // A treaty result is a reviewed external legal conclusion, never inferred.
  if(r.status==='deemed-nonresident-250-5'?r.treatyReview!=='foreign-exclusive-assumed':r.treatyReview!=='no-displacing-treaty-assumed')return fail('treaty-review-unresolved-or-inconsistent');
  statuses.add(r.status);
  const count=day(r.endExclusive)-day(r.start);
  if(isResident(r.status))residentDays+=count;else nonresidentDays+=count;
  next=r.endExclusive;
 }
 if(next!==p.endExclusive||residentDays+nonresidentDays!==day(p.endExclusive)-day(p.start))return fail('interval-coverage-incomplete');
 // These deeming provisions describe a whole taxation year. Reject mixed
 // assumptions, rather than guessing how deeming and treaty exceptions interact.
 if([...statuses].some(s=>['deemed-250-1','deemed-250-4','deemed-94-3-part-I'].includes(s))&&statuses.size!==1&&!(temporal&&statuses.has('deemed-250-1')&&[...statuses].every(s=>['deemed-250-1','deemed-nonresident-250-5'].includes(s))))return fail('whole-year-deeming-interaction-unresolved');
 let route,locators,required;
 if(statuses.has('deemed-94-3-part-I')){
  route='trust-section-94-specialized';locators=['94(3)','94(4)','2(1)'];required=['section-94-income-and-deduction-rules','trust-specific-foreign-credit-and-beneficiary-rules'];
 }else if(residentDays&&nonresidentDays){
  if(k!=='individual')return fail('entity-residence-transition-and-deemed-year-end-unresolved');
  route='individual-section-114';locators=['2(1)','114','115(1)'];required=['section-114-a-income-with-nonresident-period-restrictions','section-114-b-permitted-deductions','section-114-c-applicable-other-deductions','credits-and-provincial-rules','departure-arrival-events'];
 }else if(residentDays){
  route='resident-part-I';locators=['2(1)','2(2)','250'];required=['section-3-income','division-C-deductions','tax-rates-and-credits','entity-specific-and-regional-rules'];
 }else{
  route='nonresident-part-I-review';locators=['2(3)','115','250(5)'];required=['section-2-3-nexus-including-prior-years','section-115-income-and-deductions','treaty-and-election-review','separate-Part-XIII-and-other-tax-review'];
 }
 if(temporal)locators=[...new Set([...locators,'250(1)','250(2)','250(3)','250(5)'])];
 return {...base(),status:'conditional-route',route,locators,required,residentDays,nonresidentDays,taxpayerKind:k,taxYear:y,
  period:{...p},note:'Day counts are coverage evidence, not a tax proration. This route neither determines actual residence nor proves liability.'};
}
// Narrow arithmetic component of section 114: use only amounts already
// determined under the cited paragraphs. No raw income or deduction eligibility
// is inferred. Inputs are hypothetical, and the output is not an annual tax.
function quoteSection114Base(input){
 const unavailable=reason=>({schema:'canada-section-114-base/v1',status:'unavailable',reason,taxableIncomeCents:null,actualTaxCAD:null,complete:false,production_eligible:false});
 if(!exactKeys(input,['residenceFacts','amountBasis','section114aIncomeCents','section114bDeductionsCents','section114cDeductionsCents']))return unavailable('invalid-input-contract');
 const route=routePartIResidence(input.residenceFacts);
 if(route.route!=='individual-section-114')return unavailable('section-114-route-required');
 if(input.amountBasis!=='hypothetical-amounts-already-determined-under-114-a-b-c')return unavailable('statutory-amounts-unresolved');
 const a=input.section114aIncomeCents,b=input.section114bDeductionsCents,c=input.section114cDeductionsCents;
 if(![a,b,c].every(money)||!Number.isSafeInteger(b+c))return unavailable('amounts-unknown-negative-or-unsafe');
 return {...unavailable(null),status:'conditional-taxable-base-component',taxableIncomeCents:Math.max(0,a-b-c),
  section114aIncomeCents:a,section114bDeductionsCents:b,section114cDeductionsCents:c,source:SOURCE,sectionSha256:SECTIONS['114'],route,
  note:'The caller must independently determine the statutory amounts, all deductions and the annual return. No personal tax quote.'};
}

const RESIDENCE_TYPES=['1','2','3','4','5','6','7'],RESIDENCE_STATUSES=['1','2','3','4','5'],RESIDENCE_REGIONS='AB BC MB NB NL NS NT NU ON PE QC SK YT'.split(' ');
const RC4018='https://www.canada.ca/en/revenue-agency/services/forms-publications/publications/rc4018/chapter-1.html';
const ITA='https://laws-lois.justice.gc.ca/eng/acts/I-3.3/';
const exactSet=(a,b)=>Array.isArray(a)&&a.length===b.length&&new Set(a).size===a.length&&a.every(x=>b.includes(x));
// Reporting hierarchy only: selection is neither a factual declaration nor legal eligibility.
function buildResidenceConditionGraph(types=RESIDENCE_TYPES,statuses=RESIDENCE_STATUSES,regions=RESIDENCE_REGIONS){
 if(!exactSet(types,RESIDENCE_TYPES)||!exactSet(statuses,RESIDENCE_STATUSES)||!exactSet(regions,RESIDENCE_REGIONS))throw Error('residence condition source inventory changed; review required');
 const nodes=[],add=(id,parent,kind,rule,source,entrypoint=null)=>nodes.push({id,parent,kind,rule,source,entrypoint});
 for(const t of RESIDENCE_TYPES){
  if(t==='2'||t==='3')for(const s of t==='2'?['1','2','5']:['1','2','3','4']){
   const k=t+'/'+s;add(k,t,'status','T1:17700:'+s,RC4018,'routePartIResidence');
   if(s==='1'||s==='2')for(const n of ['115','116','216','217'])add(k+'/ITA '+n,k,'income-route','ITA '+n,ITA+'section-'+n+'.html',n==='115'?'routePartIResidence':null);
   if(t==='2'&&s==='5'){add(k+'/T1248',k,'reporting-condition','T1248',RC4018);for(const region of RESIDENCE_REGIONS)add(k+'/province/'+region,k,'jurisdiction','residential-ties',RC4018);}
   if(t==='3'&&s==='2')add(k+'/ITA 250(5)',k,'treaty-condition','ITA 250(5)',ITA+'section-250.html','routePartIResidence');
   if(t==='3'&&s==='3')add(k+'/ITA 250(1)(a)',k,'residence-condition','ITA 250(1)(a)',ITA+'section-250.html','assessSojourner250');
   if(t==='3'&&s==='4')add(k+'/ITA 250(1)',k,'residence-condition','ITA 250(1)',ITA+'section-250.html','assessSpecialDeeming250');
  }
  if(t==='4'||t==='5')add(t+'/ITA 114',t,'period-condition','ITA 114',ITA+'section-114.html','quoteSection114Base');
  if(t==='5')for(const n of ['T1243','T1244','T1161'])add(t+'/'+n,t,'departure-condition',n,'https://www.canada.ca/en/revenue-agency/services/forms-publications/forms/'+n.toLowerCase()+'.html');
  if(t==='6'||t==='7')add(t+'/RC4018 '+t,t,'income-nexus-condition','RC4018 '+t,RC4018);
 }
 return {schema:'canada-residence-condition-graph/v1',production_eligible:false,complete:false,reportingEdition:2025,types:[...RESIDENCE_TYPES],statuses:[...RESIDENCE_STATUSES],regions:[...RESIDENCE_REGIONS],nodes};
}
// A selected condition is considered, not assumed true. Only a reviewed
// hypothetical section 114 input can produce a conditional monetary component.
function evaluateResidenceSelection(input={}){
 const g=buildResidenceConditionGraph(),ids=g.nodes.map(n=>n.id),valid=(xs,allowed)=>Array.isArray(xs)&&new Set(xs).size===xs.length&&xs.every(x=>allowed.includes(x));
 const base={schema:'canada-residence-selection-result/v1',complete:false,production_eligible:false,actualTaxCAD:null,actualResidency:null,actualNetCashCAD:null,route:null,section114:null};
 if(!input||!['auto','manual'].includes(input.mode))return {...base,status:'unavailable',reason:'invalid-selection-mode',rows:[]};
 const types=input.mode==='auto'?g.types:input.selectedTypes,selected=input.mode==='auto'?ids:input.selectedConditions;
 if(!valid(types,g.types)||!valid(selected,ids)||(input.mode==='auto'&&(Object.hasOwn(input,'selectedTypes')&&!exactSet(input.selectedTypes,g.types)||Object.hasOwn(input,'selectedConditions')&&!exactSet(input.selectedConditions,ids))))return {...base,status:'unavailable',reason:'invalid-selection',rows:[]};
 const picked=new Set(selected),active=new Set(types),enabled=new Set();
 const rows=g.nodes.map(n=>{const on=picked.has(n.id)&&(active.has(n.parent)||enabled.has(n.parent));if(on)enabled.add(n.id);return {...n,status:on?'unresolved':'not-selected',reason:on?'tax-facts-and-verified-rule-required':'not-selected-or-parent-not-selected'}});
 let route=null,section114=null;
 if(input.residenceFacts){
  route=routePartIResidence(input.residenceFacts);
  // Never infer a reporting type merely from a Part I route. Direction for
  // the narrow 114 case requires a single nonresident/resident transition.
  if(route.route==='individual-section-114'&&input.section114Amounts){
   const intervals=input.residenceFacts.intervals;
   const k=intervals.length===2?(isResident(intervals[0].status)?'5':'4'):null;
   const id=k&&k+'/ITA 114';
   if(id&&enabled.has(id)){
    const q=quoteSection114Base({...input.section114Amounts,residenceFacts:input.residenceFacts});
    if(q.status==='conditional-taxable-base-component'){section114=q;const row=rows.find(n=>n.id===id);row.status='conditional-component';row.reason='hypothetical-section-114-base-only-not-final-tax';}
   }
  }
 }
 return {...base,status:'partial-selection',reason:'full-annual-tax-and-applicability-not-established',selectedTypes:[...types],selectedConditions:[...enabled],rows,route,section114,unresolved:rows.filter(n=>n.status==='unresolved').map(n=>n.id)};
}

module.exports={routePartIResidence,quoteSection114Base,buildResidenceConditionGraph,evaluateResidenceSelection,SOURCE,SECTIONS};
