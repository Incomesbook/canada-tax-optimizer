'use strict';
// Conditional source-backed rule for ITA 250(1)(a), not a residency adjudicator.
// Every date and classification is a synthetic scenario assumption. Actual
// factual ties, temporary residence and treaty conclusions require separate evidence.
const {routePartIResidence,SOURCE,SECTIONS}=require('./tax-residence-route.cjs');
const RULE=Object.freeze({rule_id:'CA-ITA-250-1-a-sojourner',version:1,tax_type:'ITA-Part-I',domain_id:'T03',year:2026,source:SOURCE,sectionSha256:SECTIONS['250'],locators:['250(1)(a)','250(2)','250(3)','250(5)'],guidance:'https://www.canada.ca/en/revenue-agency/services/tax/technical-information/income-tax/income-tax-folios-index/series-5-international-residency/folio-1-residency/income-tax-folio-s5-f1-c1-determining-individual-s-residence-status.html',guidanceParagraphs:['1.30','1.31','1.32','1.33','1.34','1.36','1.37','1.38'],thresholdDays:183,review_state:'conditional-candidate-not-production',production_eligible:false});
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
const exact=(o,ks)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===ks.length&&ks.every(k=>own(o,k));
const iso=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(Date.parse(s)).toISOString().slice(0,10)===s;
const day=s=>Date.parse(s)/86400000;
const evidence=s=>typeof s==='string'&&s.trim().length>0&&s.length<=160;
const result=(reason)=>({schema:'canada-sojourner-rule-result/v1',status:'unavailable',reason,rule:RULE,sojournDays:null,nonSojournPresenceDays:null,domesticCandidate:null,finalCandidate:null,route:null,actualResidency:null,actualTaxCAD:null,complete:false,production_eligible:false});
function assessSojourner250(input){
 if(!exact(input,['schema','taxYear','purpose','classificationBasis','factualResidence','otherDeeming','presenceCoverage','stays','treaty','evidenceRef']))return result('invalid-input-contract');
 if(input.schema!=='canada-sojourner-facts/v1'||input.taxYear!==2026||input.purpose!=='ITA-Part-I'||input.classificationBasis!=='hypothetical-reviewed-predicate-facts'||!evidence(input.evidenceRef))return result('scope-or-evidence-not-reviewed');
 if(input.factualResidence!=='not-factually-resident-at-any-time-assumed')return result('factual-or-part-year-residence-requires-other-route');
 // This rule does not decide military/service/family/dependency or cessation rules.
 if(input.otherDeeming!=='250-1-b-c-d-d1-f-g-and-250-2-reviewed-not-applicable-assumed')return result('other-deeming-or-cessation-unresolved');
 if(input.presenceCoverage!=='complete-calendar-year-reviewed-assumed'||!Array.isArray(input.stays)||input.stays.length>365)return result('presence-inventory-unresolved');
 if(!exact(input.treaty,['status','grandfather1998Review','evidenceRef'])||!evidence(input.treaty.evidenceRef))return result('treaty-evidence-unresolved');
 const t=input.treaty;
 if(!['no-displacement-entire-year-assumed','foreign-exclusive-entire-year-assumed'].includes(t.status))return result('treaty-unresolved-or-period-transition');
 if(t.status==='foreign-exclusive-entire-year-assumed'&&t.grandfather1998Review!=='reviewed-not-applicable-assumed')return result('treaty-historical-exception-unresolved');
 if(t.status==='no-displacement-entire-year-assumed'&&t.grandfather1998Review!=='not-needed-for-no-displacement')return result('treaty-review-inconsistent');
 let prev='2026-01-01',sojournDays=0,nonSojournPresenceDays=0;
 for(const s of input.stays){
  if(!exact(s,['start','endExclusive','classification','evidenceRef'])||!iso(s.start)||!iso(s.endExclusive)||s.start<prev||s.start>=s.endExclusive||s.endExclusive>'2027-01-01'||!evidence(s.evidenceRef))return result('stay-boundary-overlap-order-or-evidence');
  if(!['sojourning-assumed','presence-not-sojourning-assumed'].includes(s.classification))return result('stay-classification-unresolved');
  const count=day(s.endExclusive)-day(s.start);
  if(s.classification==='sojourning-assumed')sojournDays+=count;
  else nonSojournPresenceDays+=count;
  prev=s.endExclusive;
 }
 if(sojournDays+nonSojournPresenceDays>365)return result('presence-accounting');
 const domestic=sojournDays>=RULE.thresholdDays?'deemed-250-1':'nonresident';
 const final=domestic==='deemed-250-1'&&t.status==='foreign-exclusive-entire-year-assumed'?'deemed-nonresident-250-5':domestic;
 const facts={schema:'canada-part-I-residence-facts/v1',purpose:'ITA-Part-I',taxpayerKind:'individual',taxYear:2026,period:{start:'2026-01-01',endExclusive:'2027-01-01'},classificationBasis:'hypothetical-final-legal-classification',dayGranularitySufficient:true,intervals:[{start:'2026-01-01',endExclusive:'2027-01-01',status:final,treatyReview:final==='deemed-nonresident-250-5'?'foreign-exclusive-assumed':'no-displacing-treaty-assumed',evidenceRef:input.evidenceRef}]};
 const route=routePartIResidence(facts);
 if(route.status!=='conditional-route')return result('existing-route-rejected');
 return {...result(null),status:'conditional-rule-result',sojournDays,nonSojournPresenceDays,domesticCandidate:domestic,finalCandidate:final,route,routeFacts:facts,
  downstream:final==='deemed-250-1'?['worldwide-income-scope-review','federal-surtax-section-120-review','Quebec-deemed-residence-and-relief-review','provincial-PE-and-credit-eligibility-review','separate-other-tax-purpose-review']:['nonresident-nexus-section-2-3-and-115-review','Part-XIII-and-treaty-review','departure-or-entry-events-review','separate-other-tax-purpose-review'],
  note:'Count classified temporary residence days including partial days once. Presence alone is not sojourning. The input must consolidate overlaps and establish classification; gaps are assumed absence only under complete inventory. No actual legal status, tax, credit, or provincial liability is determined.'};
}
module.exports={assessSojourner250,RULE};
