'use strict';
const test=require('node:test'),a=require('node:assert/strict');
const {routePartIResidence:r,quoteSection114Base:q}=require('./statutory-calculation.cjs');
const seg=(start,endExclusive,status='factual-resident',treatyReview='no-displacing-treaty-assumed')=>({start,endExclusive,status,treatyReview,evidenceRef:'synthetic-case'});
const all=(status='factual-resident',kind='individual',treaty)=>({schema:'canada-part-I-residence-facts/v1',purpose:'ITA-Part-I',taxpayerKind:kind,taxYear:2026,period:{start:'2026-01-01',endExclusive:'2027-01-01'},classificationBasis:'hypothetical-final-legal-classification',dayGranularitySufficient:true,intervals:[seg('2026-01-01','2027-01-01',status,treaty)]});
const mixed=()=>({...all(),intervals:[seg('2026-01-01','2026-07-01','nonresident'),seg('2026-07-01','2027-01-01')]});
const amounts=()=>({residenceFacts:mixed(),amountBasis:'hypothetical-amounts-already-determined-under-114-a-b-c',section114aIncomeCents:7000000,section114bDeductionsCents:100000,section114cDeductionsCents:200000});
test('full-year factual resident only conditional route',()=>{const x=r(all());a.equal(x.route,'resident-part-I');a.equal(x.residentDays,365);a.equal(x.actualResidency,null);a.equal(x.complete,false)});
test('ordinary residence route',()=>a.equal(r(all('ordinary-resident')).route,'resident-part-I'));
test('deemed resident final conclusion only',()=>a.equal(r(all('deemed-250-1')).route,'resident-part-I'));
test('nonresident route does not prove taxable nexus',()=>{const x=r(all('nonresident'));a.equal(x.route,'nonresident-part-I-review');a.equal(x.actualTaxCAD,null);a.ok(x.required.includes('section-2-3-nexus-including-prior-years'))});
test('treaty override',()=>a.equal(r(all('deemed-nonresident-250-5','individual','foreign-exclusive-assumed')).route,'nonresident-part-I-review'));
test('part-year uses section 114 not rate proration',()=>{const x=r(mixed());a.equal(x.route,'individual-section-114');a.equal(x.nonresidentDays,181);a.equal(x.residentDays,184)});
test('reverse migration',()=>{const x=mixed();x.intervals=[seg('2026-01-01','2026-07-01'),seg('2026-07-01','2027-01-01','nonresident')];a.equal(r(x).route,'individual-section-114')});
test('corporate deemed resident route',()=>a.equal(r(all('deemed-250-4','corporation')).route,'resident-part-I'));
test('trust s94 route is purpose-specific',()=>{const x=r(all('deemed-94-3-part-I','trust'));a.equal(x.route,'trust-section-94-specialized');a.ok(x.locators.includes('94(4)'))});
test('corporation split period must not use s114',()=>{const x=mixed();x.taxpayerKind='corporation';a.equal(r(x).status,'unavailable')});
test('trust split period must not use s114',()=>{const x=mixed();x.taxpayerKind='trust';a.equal(r(x).status,'unavailable')});
for(const [name,mutate] of [
 ['wrong purpose',x=>x.purpose='GST-HST'],['unreviewed year',x=>x.taxYear=2027],
 ['gap',x=>x.intervals[1].start='2026-07-02'],['overlap',x=>x.intervals[1].start='2026-06-30'],
 ['invalid date',x=>x.intervals[0].start='2026-02-30'],['reversed',x=>x.intervals.reverse()],
 ['incomplete',x=>x.intervals.pop()],['unknown',x=>x.intervals[0].status='unknown'],
 ['unknown treaty',x=>x.intervals[0].treatyReview='unknown'],['missing evidence',x=>x.intervals[0].evidenceRef=''],
 ['whole-year deeming mixed',x=>x.intervals[1].status='deemed-250-1'],
 ['trust rule on individual',x=>x.intervals[1].status='deemed-94-3-part-I'],
 ['unresolved day precision',x=>x.dayGranularitySufficient=false],
 ['unreviewed classification',x=>x.classificationBasis='claimed-by-user'],
 ['wrong individual period',x=>x.period.start='2026-02-01'],
 ['inconsistent treaty override',x=>x.intervals[0].status='deemed-nonresident-250-5']
])test(name,()=>{const x=mixed();mutate(x);a.equal(r(x).status,'unavailable');a.equal(r(x).actualTaxCAD,null)});
test('section114 arithmetic from preclassified amounts',()=>{const x=q(amounts());a.equal(x.taxableIncomeCents,6700000);a.equal(x.complete,false);a.equal(x.actualTaxCAD,null);a.equal(x.production_eligible,false)});
test('section114 floors taxable base at zero',()=>{const x=amounts();x.section114aIncomeCents=10;a.equal(q(x).taxableIncomeCents,0)});
test('section114 exact cent',()=>{const x=amounts();x.section114aIncomeCents=300001;a.equal(q(x).taxableIncomeCents,1)});
for(const [name,mutate] of [
 ['null income',x=>x.section114aIncomeCents=null],['negative amount',x=>x.section114bDeductionsCents=-1],
 ['fractional cent',x=>x.section114cDeductionsCents=.1],['overflow',x=>x.section114bDeductionsCents=Number.MAX_SAFE_INTEGER],
 ['unclassified money',x=>x.amountBasis='gross-income'],['wrong route',x=>x.residenceFacts=all()]
])test(name,()=>{const x=amounts();mutate(x);a.equal(q(x).taxableIncomeCents,null)});

const {buildResidenceConditionGraph:graph,evaluateResidenceSelection:evalSelection}=require('./statutory-calculation.cjs');
test('AUTO includes every condition without assuming tax facts',()=>{const g=graph(),x=evalSelection({mode:'auto'});a.equal(g.nodes.length,47);a.equal(x.selectedConditions.length,47);a.equal(x.unresolved.length,47);a.equal(x.actualTaxCAD,null);a.equal(x.complete,false);a.throws(()=>graph(['1'],g.statuses,g.regions));});
test('manual hierarchy and distinct cross references',()=>{const g=graph(),x=evalSelection({mode:'manual',selectedTypes:g.types,selectedConditions:g.nodes.map(n=>n.id).filter(id=>id!=='2/1')});a.equal(x.selectedConditions.length,42);a.ok(!x.selectedConditions.includes('2/1/ITA 216'));a.ok(x.selectedConditions.includes('3/1/ITA 216'));});
test('section114 only evaluated when the selected condition and reviewed facts agree',()=>{const {residenceFacts,...section114Amounts}=amounts();const x=evalSelection({mode:'auto',residenceFacts,section114Amounts});a.equal(x.section114.taxableIncomeCents,6700000);a.equal(x.rows.find(n=>n.id==='4/ITA 114').status,'conditional-component');a.equal(x.actualTaxCAD,null);const y=evalSelection({mode:'manual',selectedTypes:['5'],selectedConditions:['5/ITA 114'],residenceFacts,section114Amounts});a.equal(y.section114,null);a.equal(y.actualNetCashCAD,null);});
test('malformed selection rejected, AUTO cannot silently omit nodes',()=>{a.equal(evalSelection({mode:'manual',selectedTypes:['4'],selectedConditions:['unknown']}).status,'unavailable');a.equal(evalSelection({mode:'auto',selectedConditions:[]}).status,'unavailable');});
