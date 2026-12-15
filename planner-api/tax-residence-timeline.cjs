'use strict';
// Candidate reconciliation of separately reviewed legal basis decisions.
// It does not adjudicate factual ties, statutory event eligibility or treaties.
const {routePartIResidence,SOURCE,SECTIONS}=require('./tax-residence-route.cjs');
const START='2026-01-01',END='2027-01-01';
const clauses=['a','b','c','d','d.1','f','g'];
const cessationClauses=new Set(['b','c','d','d.1','f']);
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
const exact=(o,ks)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===ks.length&&ks.every(k=>own(o,k));
const evidence=s=>typeof s==='string'&&s.trim().length>0&&s.length<=160;
const iso=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(Date.parse(s)).toISOString().slice(0,10)===s;
const days=(a,b)=>(Date.parse(b)-Date.parse(a))/86400000;
const RULE=Object.freeze({rule_id:'CA-ITA-250-individual-timeline',version:1,tax_type:'ITA-Part-I',year:2026,source:SOURCE,sectionSha256:SECTIONS['250'],locators:['250(1)','250(2)','250(3)','250(5)','114'],production_eligible:false});
const base=(reason)=>({schema:'canada-individual-residence-timeline-result/v1',status:'unavailable',reason,rule:RULE,timeline:null,route:null,routeFacts:null,actualResidency:null,actualTaxCAD:null,complete:false,production_eligible:false});
function validatePartition(rows,treaty){
 if(!Array.isArray(rows)||rows.length<1||rows.length>365)return false;
 let next=START;
 for(const r of rows){
  if(!exact(r,treaty?['start','endExclusive','status','evidenceRef','historicalExceptionReview']:['start','endExclusive','status','evidenceRef'])||!iso(r.start)||!iso(r.endExclusive)||r.start!==next||r.start>=r.endExclusive||r.endExclusive>END||!evidence(r.evidenceRef))return false;
  if(treaty){
   if(!['no-displacement-assumed','foreign-exclusive-assumed','unknown'].includes(r.status))return false;
   const expected=r.status==='foreign-exclusive-assumed'?'reviewed-not-applicable-assumed':r.status==='unknown'?'unknown':'not-needed-for-no-displacement';
   if(r.historicalExceptionReview!==expected)return false;
  }else if(!['factual-resident-assumed','not-factual-resident-assumed','unknown'].includes(r.status))return false;
  next=r.endExclusive;
 }
 return next===END;
}
function reconcileIndividualResidence250(input){
 if(!exact(input,['schema','taxYear','purpose','classificationBasis','dayGranularitySufficient','factual','treaty','deeming','evidenceRef']))return base('invalid-input-contract');
 if(input.schema!=='canada-individual-residence-timeline-facts/v1'||input.taxYear!==2026||input.purpose!=='ITA-Part-I'||input.classificationBasis!=='hypothetical-reviewed-basis-decisions'||input.dayGranularitySufficient!==true||!evidence(input.evidenceRef))return base('scope-or-evidence-not-reviewed');
 if(!validatePartition(input.factual,false)||!validatePartition(input.treaty,true))return base('incomplete-or-invalid-time-partition');
 if(!exact(input.deeming,['coverage','decisions','section2502Review'])||input.deeming.coverage!=='all-active-paragraphs-reviewed-assumed'||!Array.isArray(input.deeming.decisions)||input.deeming.decisions.length!==clauses.length)return base('deeming-coverage-unresolved');
 const decisions=new Map();
 for(const d of input.deeming.decisions){
  if(!exact(d,['clause','status','evidenceRef','cessation'])||!clauses.includes(d.clause)||decisions.has(d.clause)||!['not-applicable-assumed','whole-year-assumed','limited-by-250-2-assumed','unknown'].includes(d.status)||!evidence(d.evidenceRef))return base('invalid-deeming-decision');
  if(d.status==='limited-by-250-2-assumed'){
   const c=d.cessation;
   if(!cessationClauses.has(d.clause)||!exact(c,['date','triggerRef','linkageReview'])||!iso(c.date)||c.date<START||c.date>=END||!evidence(c.triggerRef)||c.linkageReview!==(d.clause==='f'?'linked-qualifying-sponsor-and-child-reviewed-assumed':'qualifying-principal-cessation-reviewed-assumed'))return base('section-250-2-trigger-or-linkage-unresolved');
  }else if(d.cessation!==null)return base('unexpected-cessation');
  decisions.set(d.clause,d);
 }
 const limited=[...decisions.values()].filter(d=>d.status==='limited-by-250-2-assumed');
 const whole=[...decisions.values()].filter(d=>d.status==='whole-year-assumed');
 const unknown=[...decisions.values()].filter(d=>d.status==='unknown');
 if(limited.length&&(limited.length!==1||whole.length||unknown.length))return base('complex-section-250-2-multiple-bases-review-required');
 if(input.deeming.section2502Review!==(limited.length?'single-linked-cessation-no-other-deeming-basis-assumed':'no-applicable-cessation-reviewed-assumed'))return base('section-250-2-review-unresolved');
 // 250(1)(a) scenario requires reviewed sojourning, not factual residence
 // on any day. Do not expand the previous component's legal scope.
 if(whole.some(d=>d.clause==='a')&&input.factual.some(r=>r.status!=='not-factual-resident-assumed'))return base('sojourner-factual-interaction-review-required');
 const cuts=new Set([START,END]);
 for(const r of [...input.factual,...input.treaty]){cuts.add(r.start);cuts.add(r.endExclusive);}
 for(const d of limited)cuts.add(d.cessation.date);
 const sorted=[...cuts].sort(),timeline=[],intervals=[];
 let fi=0,ti=0,residentDays=0,nonresidentDays=0,unknownDays=0;
 for(let i=0;i<sorted.length-1;i++){
  const start=sorted[i],endExclusive=sorted[i+1];
  while(input.factual[fi].endExclusive<=start)fi++;
  while(input.treaty[ti].endExclusive<=start)ti++;
  const f=input.factual[fi],t=input.treaty[ti];
  const active=[...whole,...limited.filter(d=>start<d.cessation.date)];
  let domestic=active.some(d=>d.status==='whole-year-assumed')?'deemed-250-1':active.length?'deemed-250-2':f.status==='factual-resident-assumed'?'factual-resident':f.status==='unknown'||unknown.length?'unknown':'nonresident';
  // A missing legal basis or incomplete factual/treaty review is never
  // treated as absent, even where a provisional resident basis exists.
  let final=unknown.length||f.status==='unknown'||t.status==='unknown'?'unknown':domestic;
  if(final!=='unknown'&&domestic!=='nonresident'&&t.status==='foreign-exclusive-assumed')final='deemed-nonresident-250-5';
  const n=days(start,endExclusive);
  if(final==='unknown')unknownDays+=n;
  else if(['nonresident','deemed-nonresident-250-5'].includes(final))nonresidentDays+=n;
  else residentDays+=n;
  timeline.push({start,endExclusive,days:n,factual:f.status,factualEvidence:f.evidenceRef,activeDeeming:active.map(d=>({clause:d.clause,evidenceRef:d.evidenceRef,cessation:d.cessation})),unresolvedDeeming:unknown.map(d=>d.clause),domesticCandidate:domestic,treaty:t.status,treatyEvidence:t.evidenceRef,finalCandidate:final});
  if(final!=='unknown')intervals.push({start,endExclusive,status:final,treatyReview:final==='deemed-nonresident-250-5'?'foreign-exclusive-assumed':'no-displacing-treaty-assumed',evidenceRef:input.evidenceRef});
 }
 if(residentDays+nonresidentDays+unknownDays!==365)return base('day-accounting-failed');
 const diagnostic={...base(null),timeline,residentDays,nonresidentDays,unknownDays};
 if(unknownDays)return {...diagnostic,status:'review-required',reason:'unresolved-residency-periods'};
 const facts={schema:'canada-part-I-residence-facts/v1',purpose:'ITA-Part-I',taxpayerKind:'individual',taxYear:2026,period:{start:START,endExclusive:END},classificationBasis:'hypothetical-reconciled-temporal-classification',dayGranularitySufficient:true,intervals};
 const route=routePartIResidence(facts);
 if(route.status!=='conditional-route'||route.residentDays!==residentDays||route.nonresidentDays!==nonresidentDays)return {...diagnostic,status:'review-required',reason:'shared-route-rejected'};
 return {...diagnostic,status:'conditional-timeline',route,routeFacts:facts,required:['income-and-deduction-scope-per-period','section-114-if-part-year','arrival-departure-section-128-1-review','province-and-credit-eligibility','separate-tax-purpose-review'],note:'Legal basis decisions and treaty conclusions are hypothetical reviewed inputs, not determined from dates or citizenship. Counts are coverage, not tax proration.'};
}
module.exports={reconcileIndividualResidence250,RULE};
