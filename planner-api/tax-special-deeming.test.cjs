'use strict';
const test=require('node:test'),a=require('node:assert/strict');
const {assessSpecialDeeming250:r}=require('./statutory-calculation.cjs');
const reference=require('./personal-reviewed-reference.json');
const now=Date.parse(reference.sources['CRA-PERSONAL-CREDITS-2026'].checked);
const event=(props)=>({eventId:'e1',date:'2026-06-01',evidenceRef:'synthetic-event',...props});
const f=()=>({schema:'canada-special-deeming-facts/v1',taxYear:2026,purpose:'ITA-Part-I',classificationBasis:'hypothetical-reviewed-predicate-facts',inventories:Object.fromEntries(['b','c','d','d.1','f','g'].map(k=>[k,{coverage:'complete-assumed',events:[]}])),childAnnualIncomeCents:null,personalReference:reference,now,otherBasisReview:'factual-residence-and-250-1-a-not-applicable-assumed',cessation:{status:'none-reviewed-assumed',events:[]},treaty:{status:'no-displacement-entire-year-assumed',grandfather1998Review:'not-needed-for-no-displacement',evidenceRef:'synthetic-treaty'},evidenceRef:'synthetic-case'});
const props={
 b:{forcesMember:true},
 c:{qualifyingGovernmentOfficeOrEmployment:true,residentImmediatelyBeforeAppointmentOrEmployment:true,representationAllowanceForYear:false},
 d:{servicesOutsideCanada:true,prescribedProgramITR3400:true,residentInThreeMonthsBeforeServicesCommenced:true},
 'd.1':{overseasForcesSchoolStaff:true,returnFiledOnRequiredResidenceBasis:true},
 f:{childOfQualifyingPerson:true,dependentForSupport:true,sponsorQualifiesUnderB_C_D_D1:true},
 g:{agreementInForceInCanada:true,foreignIncomeTaxOtherwisePayable:true,entitledToExemption:true,statutoryIncomeScopeCondition:true,exemptionBecauseOfQualifyingFamilyRelationship:true,relatedNonTrustIndividualResidentInCanadaAtThatTime:true}
};
const withEvent=k=>{const x=f();x.inventories[k].events=[event(props[k])];x.childAnnualIncomeCents=0;return x;};
for(const k of Object.keys(props))test('positive statutory paragraph '+k,()=>{const x=r(withEvent(k));a.equal(x.predicates[k],true);a.equal(x.finalCandidate,'deemed-250-1');a.equal(x.route.route,'resident-part-I');a.equal(x.actualTaxCAD,null);a.equal(x.production_eligible,false)});
test('no positive basis does not prove nonresidence',()=>{const x=r(f());a.equal(x.finalCandidate,null);a.equal(x.positive.length,0)});
test('representation allowance alternative',()=>{const x=withEvent('c');x.inventories.c.events[0].residentImmediatelyBeforeAppointmentOrEmployment=false;x.inventories.c.events[0].representationAllowanceForYear=true;a.equal(r(x).predicates.c,true)});
test('no cross-event joining',()=>{const x=withEvent('c');x.inventories.c.events=[event({qualifyingGovernmentOfficeOrEmployment:true,residentImmediatelyBeforeAppointmentOrEmployment:false,representationAllowanceForYear:false}),{...event({qualifyingGovernmentOfficeOrEmployment:false,residentImmediatelyBeforeAppointmentOrEmployment:true,representationAllowanceForYear:true}),eventId:'e2'}];a.equal(r(x).predicates.c,false)});
test('prescribed program required',()=>{const x=withEvent('d');x.inventories.d.events[0].prescribedProgramITR3400=false;a.equal(r(x).predicates.d,false)});
test('school return basis required',()=>{const x=withEvent('d.1');x.inventories['d.1'].events[0].returnFiledOnRequiredResidenceBasis=false;a.equal(r(x).predicates['d.1'],false)});
test('child threshold is existing federal maximum 2026',()=>{const x=withEvent('f');x.childAnnualIncomeCents=1645200;const y=r(x);a.equal(y.childThresholdCents,1645200);a.equal(y.predicates.f,true);x.childAnnualIncomeCents++;a.equal(r(x).predicates.f,false)});
test('child negative income permitted as reviewed amount',()=>{const x=withEvent('f');x.childAnnualIncomeCents=-1;a.equal(r(x).predicates.f,true)});
test('stale BPA source unresolved',()=>{const x=withEvent('f');x.now+=8*86400000;const y=r(x);a.equal(y.predicates.f,null);a.equal(y.status,'review-required');a.equal(y.finalCandidate,null)});
test('missing child income not zero',()=>{const x=withEvent('f');x.childAnnualIncomeCents=null;a.equal(r(x).predicates.f,null)});
test('child dependency must be proved',()=>{const x=withEvent('f');x.inventories.f.events[0].dependentForSupport=false;a.equal(r(x).predicates.f,false)});
test('agreement income scope unresolved',()=>{const x=withEvent('g');x.inventories.g.events[0].statutoryIncomeScopeCondition=null;a.equal(r(x).predicates.g,null)});
test('foreign exemption must be because of family relationship',()=>{const x=withEvent('g');x.inventories.g.events[0].exemptionBecauseOfQualifyingFamilyRelationship=false;a.equal(r(x).predicates.g,false)});
test('partial inventory is unknown not false',()=>{const x=f();x.inventories.b.coverage='incomplete';a.equal(r(x).predicates.b,null)});
test('known positive plus unknown other basis blocks final route',()=>{const x=withEvent('b');x.inventories.c.coverage='incomplete';a.equal(r(x).status,'review-required');a.equal(r(x).finalCandidate,null)});
test('cessation preserves prefix candidate and unknown future',()=>{const x=withEvent('b');x.cessation={status:'events-reviewed-assumed',events:[{basis:'b',date:'2026-09-01',eventId:'cease',evidenceRef:'synthetic'}]};const y=r(x);a.equal(y.reason,'section-250-2-cessation-and-other-bases');a.deepEqual(y.cessationEvents[0].candidateDeemedPrefix,{start:'2026-01-01',endExclusive:'2026-09-01'});a.equal(y.cessationEvents[0].postCessationResidence,null);a.equal(y.finalCandidate,null)});
test('sponsor cessation separately reviewable',()=>{const x=withEvent('f');x.cessation={status:'events-reviewed-assumed',events:[{basis:'f-sponsor',date:'2026-09-01',eventId:'cease',evidenceRef:'synthetic'}]};a.equal(r(x).status,'review-required')});
test('unknown cessation blocks route',()=>{const x=withEvent('b');x.cessation.status='unknown';a.equal(r(x).finalCandidate,null)});
test('treaty override',()=>{const x=withEvent('b');x.treaty.status='foreign-exclusive-entire-year-assumed';x.treaty.grandfather1998Review='reviewed-not-applicable-assumed';a.equal(r(x).finalCandidate,'deemed-nonresident-250-5')});
for(const [name,change] of [
 ['wrong tax',x=>x.purpose='GST-HST'],['wrong year',x=>x.taxYear=2027],['actual claim',x=>x.classificationBasis='actual'],
 ['duplicate event',x=>x.inventories.b.events.push({...x.inventories.b.events[0]})],['invalid date',x=>x.inventories.b.events[0].date='2026-02-30'],
 ['unknown predicate type',x=>x.inventories.b.events[0].forcesMember='yes'],['missing evidence',x=>x.inventories.b.events[0].evidenceRef=''],
 ['unknown treaty',x=>x.treaty.status='unknown'],['historical exception unknown',x=>x.treaty.status='foreign-exclusive-entire-year-assumed'],
 ['other basis unknown',x=>x.otherBasisReview='unknown'],['cessation under wrong paragraph',x=>x.cessation={status:'events-reviewed-assumed',events:[{basis:'g',date:'2026-09-01',eventId:'cease',evidenceRef:'synthetic'}]}]
])test(name,()=>{const x=withEvent('b');change(x);const y=r(x);a.equal(y.finalCandidate,null);a.equal(y.actualTaxCAD,null)});
