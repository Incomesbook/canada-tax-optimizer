'use strict';
// Candidate Part I predicates, 2026 only. No actual legal classification.
const {routePartIResidence,SOURCE,SECTIONS}=require('./tax-residence-route.cjs');
const RULE=Object.freeze({rule_id:'CA-ITA-250-special-deeming',version:1,year:2026,tax_type:'ITA-Part-I',source:SOURCE,sectionSha256:SECTIONS['250'],locators:['250(1)(b)','250(1)(c)','250(1)(d)','250(1)(d.1)','250(1)(f)','250(1)(g)','250(2)','250(5)','118(1.1) F','117.1','ITR 3400'],production_eligible:false,review_state:'conditional-candidate-not-production'});
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
const exact=(o,ks)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===ks.length&&ks.every(k=>own(o,k));
const tri=x=>x===true||x===false||x===null;
const evidence=s=>typeof s==='string'&&s.trim().length>0&&s.length<=160;
const and=(...a)=>a.includes(false)?false:a.includes(null)?null:true;
const or=(...a)=>a.includes(true)?true:a.includes(null)?null:false;
const date=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(Date.parse(s)).toISOString().slice(0,10)===s&&s>='2026-01-01'&&s<'2027-01-01';
const fields={
 b:['forcesMember'],
 c:['qualifyingGovernmentOfficeOrEmployment','residentImmediatelyBeforeAppointmentOrEmployment','representationAllowanceForYear'],
 d:['servicesOutsideCanada','prescribedProgramITR3400','residentInThreeMonthsBeforeServicesCommenced'],
 'd.1':['overseasForcesSchoolStaff','returnFiledOnRequiredResidenceBasis'],
 f:['childOfQualifyingPerson','dependentForSupport','sponsorQualifiesUnderB_C_D_D1'],
 g:['agreementInForceInCanada','foreignIncomeTaxOtherwisePayable','entitledToExemption','statutoryIncomeScopeCondition','exemptionBecauseOfQualifyingFamilyRelationship','relatedNonTrustIndividualResidentInCanadaAtThatTime']
};
const keys=Object.keys(fields);
const base=reason=>({schema:'canada-special-deeming-result/v1',status:'unavailable',reason,rule:RULE,predicates:null,domesticCandidate:null,finalCandidate:null,route:null,actualResidency:null,actualTaxCAD:null,complete:false,production_eligible:false});
// quoteBpa is the existing, evidence-validated statutory API function; there is
// no second BPA table. Its zero-income base gives F, not the child's phased BPA.
function evaluateSpecialDeeming250(input,quoteBpa){
 if(!exact(input,['schema','taxYear','purpose','classificationBasis','inventories','childAnnualIncomeCents','personalReference','now','otherBasisReview','cessation','treaty','evidenceRef']))return base('invalid-input-contract');
 if(input.schema!=='canada-special-deeming-facts/v1'||input.taxYear!==2026||input.purpose!=='ITA-Part-I'||input.classificationBasis!=='hypothetical-reviewed-predicate-facts'||!evidence(input.evidenceRef))return base('scope-or-evidence-not-reviewed');
 if(!exact(input.inventories,keys)||!Number.isFinite(input.now))return base('inventory-contract');
 if(input.childAnnualIncomeCents!==null&&!Number.isSafeInteger(input.childAnnualIncomeCents))return base('invalid-child-income');
 const out={},counts={};
 let threshold=null,thresholdSource=null;
 // Events are separately linked facts; never OR independent conditions across appointments or relatives.
 for(const k of keys){
  const inv=input.inventories[k],fs=fields[k];
  if(!exact(inv,['coverage','events'])||!['complete-assumed','incomplete'].includes(inv.coverage)||!Array.isArray(inv.events)||inv.events.length>366)return base('invalid-inventory:'+k);
  const values=[],ids=new Set();
  for(const e of inv.events){
   if(!exact(e,['eventId','date','evidenceRef',...fs])||!evidence(e.eventId)||ids.has(e.eventId)||!date(e.date)||!evidence(e.evidenceRef)||!fs.every(n=>tri(e[n])))return base('invalid-event:'+k);
   ids.add(e.eventId);
   let v;
   if(k==='c')v=and(e.qualifyingGovernmentOfficeOrEmployment,or(e.residentImmediatelyBeforeAppointmentOrEmployment,e.representationAllowanceForYear));
   else if(k==='f'){
    const family=and(...fs.map(n=>e[n]));
    if(family!==false&&threshold===null&&typeof quoteBpa==='function'){
     const q=quoteBpa({reference:input.personalReference,year:2026,assumedNetIncomeCents:0,now:input.now});
     if(q?.status==='conditional'&&q.year===2026&&Number.isSafeInteger(q.baseCents)&&q.baseCents>0&&q.source?.sha256){threshold=q.baseCents;thresholdSource=q.source;}
    }
    const incomeTest=threshold===null||input.childAnnualIncomeCents===null?null:input.childAnnualIncomeCents<=threshold;
    v=and(family,incomeTest);
   }else v=and(...fs.map(n=>e[n]));
   values.push(v);
  }
  if(inv.coverage!=='complete-assumed')values.push(null);
  out[k]=or(...values);counts[k]=inv.events.length;
 }
 const evaluated={...base(null),status:'conditional-predicate-result',predicates:out,eventCounts:counts,childThresholdCents:threshold,childThresholdSource:thresholdSource,
  positive:keys.filter(k=>out[k]===true),unresolved:keys.filter(k=>out[k]===null),repealed:['250(1)(e)']};
 // Section 250(2) can limit the deeming period. A cessation is not itself
 // proof of nonresidence after the date; independent bases and treaties matter.
 const c=input.cessation;
 if(!exact(c,['status','events'])||!['none-reviewed-assumed','events-reviewed-assumed','unknown'].includes(c.status)||!Array.isArray(c.events)||c.events.length>366)return base('invalid-cessation-contract');
 if(c.status==='events-reviewed-assumed'){
  if(!c.events.length)return base('missing-cessation-event');
  const ids=new Set();
  for(const e of c.events){
   if(!exact(e,['basis','date','eventId','evidenceRef'])||!['b','c','d','d.1','f-sponsor'].includes(e.basis)||!date(e.date)||!evidence(e.eventId)||ids.has(e.eventId)||!evidence(e.evidenceRef))return base('invalid-cessation-event');
   ids.add(e.eventId);
  }
  return {...evaluated,status:'review-required',reason:'section-250-2-cessation-and-other-bases',cessationEvents:c.events.map(e=>({...e,candidateDeemedPrefix:{start:'2026-01-01',endExclusive:e.date},postCessationResidence:null})),required:['confirm-cessation-trigger-and-linked-dependent','resolve-other-deeming-and-factual-intervals','resolve-treaty-at-each-time','section-114-and-departure-events-if-applicable']};
 }
 if(c.events.length)return base('inconsistent-cessation-events');
 if(c.status==='unknown')return {...evaluated,status:'review-required',reason:'cessation-unresolved'};
 if(evaluated.unresolved.length)return {...evaluated,status:'review-required',reason:'predicate-coverage-unresolved'};
 if(!evaluated.positive.length)return {...evaluated,reason:'no-special-deeming-predicate-established'};
 if(input.otherBasisReview!=='factual-residence-and-250-1-a-not-applicable-assumed')return {...evaluated,status:'review-required',reason:'other-residence-bases-unresolved'};
 const t=input.treaty;
 if(!exact(t,['status','grandfather1998Review','evidenceRef'])||!evidence(t.evidenceRef))return {...evaluated,status:'review-required',reason:'treaty-evidence-unresolved'};
 const foreign=t.status==='foreign-exclusive-entire-year-assumed';
 if(!foreign&&t.status!=='no-displacement-entire-year-assumed')return {...evaluated,status:'review-required',reason:'treaty-unresolved-or-transition'};
 if(t.grandfather1998Review!==(foreign?'reviewed-not-applicable-assumed':'not-needed-for-no-displacement'))return {...evaluated,status:'review-required',reason:'treaty-historical-exception-or-inconsistency'};
 const final=foreign?'deemed-nonresident-250-5':'deemed-250-1';
 const facts={schema:'canada-part-I-residence-facts/v1',purpose:'ITA-Part-I',taxpayerKind:'individual',taxYear:2026,period:{start:'2026-01-01',endExclusive:'2027-01-01'},classificationBasis:'hypothetical-final-legal-classification',dayGranularitySufficient:true,intervals:[{start:'2026-01-01',endExclusive:'2027-01-01',status:final,treatyReview:foreign?'foreign-exclusive-assumed':'no-displacing-treaty-assumed',evidenceRef:input.evidenceRef}]};
 const route=routePartIResidence(facts);
 if(route.status!=='conditional-route')return {...evaluated,status:'review-required',reason:'shared-route-rejected'};
 return {...evaluated,status:'conditional-rule-result',domesticCandidate:'deemed-250-1',finalCandidate:final,route,routeFacts:facts,required:['income-tax-base-and-credit-review','provincial-and-section-120-review','other-tax-purposes-separate-review']};
}
module.exports={evaluateSpecialDeeming250,RULE};
