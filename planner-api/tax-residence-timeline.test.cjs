'use strict';
const test=require('node:test'),a=require('node:assert/strict');
const {reconcileIndividualResidence250:r,routePartIResidence:route,quoteSection114Base:q}=require('./statutory-calculation.cjs');
const START='2026-01-01',END='2027-01-01',CUT='2026-09-01';
const f=(start=START,endExclusive=END,status='not-factual-resident-assumed')=>({start,endExclusive,status,evidenceRef:'factual-fixture'});
const t=(start=START,endExclusive=END,status='no-displacement-assumed')=>({start,endExclusive,status,evidenceRef:'treaty-fixture',historicalExceptionReview:status==='foreign-exclusive-assumed'?'reviewed-not-applicable-assumed':status==='unknown'?'unknown':'not-needed-for-no-displacement'});
const facts=()=>({schema:'canada-individual-residence-timeline-facts/v1',taxYear:2026,purpose:'ITA-Part-I',classificationBasis:'hypothetical-reviewed-basis-decisions',dayGranularitySufficient:true,factual:[f()],treaty:[t()],deeming:{coverage:'all-active-paragraphs-reviewed-assumed',decisions:['a','b','c','d','d.1','f','g'].map(clause=>({clause,status:'not-applicable-assumed',evidenceRef:'clause-fixture',cessation:null})),section2502Review:'no-applicable-cessation-reviewed-assumed'},evidenceRef:'synthetic-case'});
const decision=(x,k)=>x.deeming.decisions.find(d=>d.clause===k);
const full=(x,k)=>{decision(x,k).status='whole-year-assumed';return x;};
const cessation=(k='b',date=CUT)=>{const x=facts(),d=decision(x,k);d.status='limited-by-250-2-assumed';d.cessation={date,triggerRef:'reviewed-trigger-fixture',linkageReview:k==='f'?'linked-qualifying-sponsor-and-child-reviewed-assumed':'qualifying-principal-cessation-reviewed-assumed'};x.deeming.section2502Review='single-linked-cessation-no-other-deeming-basis-assumed';return x;};
test('all reviewed negative bases -> conditional nonresident route',()=>{const y=r(facts());a.equal(y.route.route,'nonresident-part-I-review');a.equal(y.nonresidentDays,365);a.equal(y.actualTaxCAD,null);a.equal(y.production_eligible,false)});
test('factual whole year',()=>{const x=facts();x.factual=[f(START,END,'factual-resident-assumed')];a.equal(r(x).route.route,'resident-part-I')});
test('factual arrival',()=>{const x=facts();x.factual=[f(START,CUT),f(CUT,END,'factual-resident-assumed')];const y=r(x);a.equal(y.route.route,'individual-section-114');a.equal(y.residentDays,122);a.equal(y.nonresidentDays,243)});
test('annual deeming without factual residence',()=>{const y=r(full(facts(),'a'));a.equal(y.route.route,'resident-part-I');a.equal(y.timeline[0].domesticCandidate,'deemed-250-1')});
test('whole-year deeming displaced by treaty for part of year',()=>{const x=full(facts(),'b');x.treaty=[t(START,CUT),t(CUT,END,'foreign-exclusive-assumed')];const y=r(x);a.equal(y.route.route,'individual-section-114');a.equal(y.residentDays,243);a.equal(y.timeline[1].finalCandidate,'deemed-nonresident-250-5')});
test('treaty alone cannot create domestic residence',()=>{const x=facts();x.treaty=[t(START,END,'foreign-exclusive-assumed')];a.equal(r(x).timeline[0].finalCandidate,'nonresident')});
test('single reviewed principal cessation',()=>{const y=r(cessation());a.equal(y.route.route,'individual-section-114');a.equal(y.timeline[0].finalCandidate,'deemed-250-2');a.equal(y.timeline[1].finalCandidate,'nonresident');a.equal(y.residentDays,243)});
test('linked child cessation',()=>a.equal(r(cessation('f')).route.route,'individual-section-114'));
test('cessation at year start produces no deemed days',()=>{const y=r(cessation('b',START));a.equal(y.residentDays,0);a.equal(y.route.route,'nonresident-part-I-review')});
test('factual residence continues after cessation',()=>{const x=cessation();x.factual=[f(START,CUT),f(CUT,END,'factual-resident-assumed')];const y=r(x);a.equal(y.residentDays,365);a.equal(y.route.route,'resident-part-I')});
test('treaty and cessation cuts both preserved',()=>{const x=cessation();x.treaty=[t(START,'2026-07-01','foreign-exclusive-assumed'),t('2026-07-01',END)];const y=r(x);a.equal(y.timeline.length,3);a.equal(y.residentDays,62);a.equal(y.nonresidentDays,303)});
test('unknown factual period remains unknown and blocks route',()=>{const x=cessation();x.factual=[f(START,CUT),f(CUT,END,'unknown')];const y=r(x);a.equal(y.status,'review-required');a.equal(y.unknownDays,122);a.equal(y.route,null)});
test('unknown treaty not treated as no displacement',()=>{const x=full(facts(),'b');x.treaty=[t(START,END,'unknown')];a.equal(r(x).unknownDays,365)});
test('unknown statutory basis blocks final route',()=>{const x=facts();decision(x,'g').status='unknown';a.equal(r(x).unknownDays,365)});
test('multiple annual bases retained',()=>{const y=r(full(full(facts(),'b'),'c'));a.equal(y.timeline[0].activeDeeming.length,2);a.equal(y.residentDays,365)});
test('section 114 shares existing arithmetic',()=>{const y=r(cessation());const z=q({residenceFacts:y.routeFacts,amountBasis:'hypothetical-amounts-already-determined-under-114-a-b-c',section114aIncomeCents:7000000,section114bDeductionsCents:100000,section114cDeductionsCents:200000});a.equal(z.taxableIncomeCents,6700000);a.equal(z.actualTaxCAD,null)});
test('legacy route still rejects deemed prefix',()=>{const y=r(cessation());a.equal(route({...y.routeFacts,classificationBasis:'hypothetical-final-legal-classification'}).status,'unavailable')});
test('legacy route still rejects mixed whole-year deeming',()=>{const x=full(facts(),'b');x.treaty=[t(START,CUT),t(CUT,END,'foreign-exclusive-assumed')];const y=r(x);a.equal(route({...y.routeFacts,classificationBasis:'hypothetical-final-legal-classification'}).status,'unavailable')});
test('direct temporal route rejects whole-year deeming with ordinary nonresident period',()=>{const y=r(cessation());y.routeFacts.intervals[0].status='deemed-250-1';a.equal(route(y.routeFacts).status,'unavailable')});
for(const [name,mut] of [
 ['factual gap',x=>x.factual=[f(START,CUT),f('2026-09-02',END)]],
 ['treaty gap',x=>x.treaty=[t(START,CUT)]],
 ['invalid date',x=>x.factual[0].start='2026-02-30'],
 ['wrong year',x=>x.taxYear=2027],['wrong tax',x=>x.purpose='GST-HST'],['intraday precision unknown',x=>x.dayGranularitySufficient=false],
 ['missing clause',x=>x.deeming.decisions.pop()],['duplicate clause',x=>x.deeming.decisions[1].clause='a'],['repealed clause',x=>x.deeming.decisions[1].clause='e'],
 ['incorrect child linkage',x=>decision(x,'f').cessation.linkageReview='qualifying-principal-cessation-reviewed-assumed'],
 ['other annual basis with cessation',x=>full(x,'g')],['unreviewed cessation',x=>x.deeming.section2502Review='unknown'],
 ['foreign treaty exception unreviewed',x=>{x.treaty=[t(START,END,'foreign-exclusive-assumed')];x.treaty[0].historicalExceptionReview='unknown';}]
])test(name,()=>{const x=cessation(name==='incorrect child linkage'?'f':'b');mut(x);const y=r(x);a.equal(y.route,null);a.equal(y.actualTaxCAD,null)});
test('sojourner and factual overlap requires further legal review',()=>{const x=full(facts(),'a');x.factual=[f(START,END,'factual-resident-assumed')];a.equal(r(x).route,null)});
