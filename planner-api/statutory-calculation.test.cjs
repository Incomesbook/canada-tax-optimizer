'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {quoteStatutoryBrackets:q}=require('./statutory-calculation.cjs');
const reference=require('./generated/progressive-reference.json');
const now=Math.max(...Object.values(reference.sources).map(s=>Date.parse(s.checked)))+3600000;
const input={reference,year:2027,region:'ON',baselineCents:0,incrementCents:10000000,now};
test('known public bracket example and conditional deduction recomputation',()=>{const r=q({...input,assumedDeductionCents:100000});assert.equal(r.status,'conditional');assert.equal(r.before.componentCents,2349120);assert.equal(r.after.componentCents,2319470);assert.equal(r.savingCents,29650);assert.equal(r.actualTaxCAD,null);assert.equal(r.actualDeductibleCAD,null);assert.equal(r.complete,false);for(const x of [r.before,r.after])assert.equal(x.federalCents+x.regionalCents+x.roundingAdjustmentCents,x.componentCents);});
test('all regions and years, incremental baseline and cents, bounded monotonic recomputation',()=>{for(const year of reference.coverage.years)for(const region of 'AB BC MB NB NL NS NT NU ON PE QC SK YT'.split(' '))for(const baselineCents of [0,6004400,25000000])for(const incrementCents of [0,1,10001,10000000]){const r=q({...input,year,region,baselineCents,incrementCents,assumedDeductionCents:Math.floor(incrementCents/3)});assert.equal(r.status,'conditional');assert.ok(r.savingCents>=0);assert.equal(r.actualTaxCAD,null);}});
test('fail closed for unknown baseline, excess deduction, stale evidence and gaps',()=>{for(const x of [{baselineCents:null},{incrementCents:-1},{assumedDeductionCents:10000001},{region:'XX'},{now:now+8*86400000}])assert.equal(q({...input,...x}).status,'unavailable');const r=structuredClone(reference);r.rows.find(x=>x.year===2027&&x.region==='ON').lower_CAD=1;assert.equal(q({...input,reference:r}).reason,'band-integrity');});

const {quoteAnnualPension,quoteFederalBpa}=require('./statutory-calculation.cjs');
const personal=require('./personal-reviewed-reference.json');
const pnow=Math.max(...Object.values(personal.sources).map(s=>Date.parse(s.checked)))+3600000;
test('annual pension components match published maxima and expose rounding residual',()=>{
 for(const year of [2026,2027])for(const region of ['QC','CA-ex-QC'])for(const profile of ['employee','self-employed']){
  const row=personal.rows.find(r=>r.kind==='payroll-contributions'&&r.year===year&&r.region===region),mult=profile==='employee'?1:2;
  for(const earningsCents of [0,350000,350005,350011,350017,1000000,7460000,7670000,10000000]){
   const x=quoteAnnualPension({reference:personal,year,region,profile,earningsCents,now:pnow});assert.equal(x.status,'conditional');const c=x.components;assert.equal(c.creditBaseCents+c.deductionCents-c.payableCents,c.roundingResidualCents);assert.equal(c.roundingResidualCents,profile==='self-employed'?c.baseCents%2:0);assert.equal(c.baseCents+c.firstAdditionalCents+c.secondAdditionalCents,c.payableCents);assert.equal(x.actualContributionCAD,null);if(earningsCents===10000000)assert.equal(c.payableCents,Math.round(mult*(Number(row.parameters.pension_max)+Number(row.parameters.pension_second_max))*100));
  }
 }
});
test('BPA base reaches both ends of published phaseout and fails closed',()=>{
 for(const year of [2026,2027]){
  const p=personal.rows.find(r=>r.kind==='personal-credit-parameters'&&r.region==='FED'&&r.year===year&&r.edition_year===year).parameters;
  const q=x=>quoteFederalBpa({reference:personal,year,assumedNetIncomeCents:x,now:pnow});
  assert.equal(q(0).baseCents,Number(p.bpa_max)*100);assert.equal(q(Number(p.bpa_phase_start)*100).baseCents,Number(p.bpa_max)*100);assert.equal(q(Number(p.bpa_phase_end)*100).baseCents,Number(p.bpa_min)*100);
  assert.equal(q(Math.round((Number(p.bpa_phase_start)+Number(p.bpa_phase_end))*50)).baseCents,Math.round((Number(p.bpa_max)+Number(p.bpa_min))*50));assert.equal(q(0).actualCreditCAD,null);
 }
 assert.equal(quoteFederalBpa({reference:personal,year:2027,assumedNetIncomeCents:0,now:pnow+8*86400000}).status,'unavailable');
 const bad=structuredClone(personal);bad.rows.find(r=>r.kind==='payroll-contributions').parameters.pension_base_max='0';
 assert.equal(quoteAnnualPension({reference:bad,year:2026,region:'CA-ex-QC',profile:'employee',earningsCents:100000,now:pnow}).reason,'parameter-inconsistency');
});

test('odd-cent self-employed base follows Schedule 8 line reuse; residual explicit',()=>{const r=quoteAnnualPension({reference:personal,year:2026,region:'CA-ex-QC',profile:'self-employed',earningsCents:350011,now:pnow});assert.equal(r.components.baseCents,1);assert.equal(r.components.creditBaseCents,1);assert.equal(r.components.deductionCents,1);assert.equal(r.components.payableCents,1);assert.equal(r.components.roundingResidualCents,1);});


const {quoteTrustFederalBase}=require('./statutory-calculation.cjs');
const trustFacts={reviewedYear:2026,residentThroughoutTaxPeriod:true,partIBaseApplicable:true,specialRegimesExcluded:true,taxableAmountAfterAllocationsReviewed:true,greAppliesForPeriod:false,qdtAppliesForPeriod:false};
const trustInput={reference,year:2026,t3Code:'300',taxableIncomeCents:10000000,facts:trustFacts,now};
test('TX07 ordinary trust uses highest annual federal rate, not progressive individual rate',()=>{const r=quoteTrustFederalBase(trustInput);assert.equal(r.status,'conditional');assert.equal(r.federalBaseCents,3300000);assert.equal(r.actualTaxCAD,null);assert.equal(r.actualNetCashCAD,null);assert.equal(r.production_eligible,false);});
function gre(){return {deathDate:'2024-05-01',periodStart:'2026-01-01',periodEndExclusive:'2027-01-01',conditions:{aroseOnDeath:true,testamentaryThroughout:true,requiredIdentityProvidedAllReturns:true,firstReturnDesignation:true,noOtherEstateDesignation:true,reviewedNoOtherStatusChange:true},evidenceRef:'synthetic'}}
function qdt(){return {scopeReview:'reviewed-2026-calendar-year-complete-trust-election-and-payment-history-no-GRE-overlap-assumed',conditions:{testamentaryAroseOnDeathAtYearEnd:true,factuallyResidentThroughout:true,jointPrescribedElectionIncludedInReturn:true},electors:[{id:'B1',namedInInstrument:true,individual:true,dtcEligibleForBeneficiaryYear:true,noOtherJointElection:true,identityProvided:true}],history:{priorQDT:true,priorElectorRemainsAtYearEnd:true,yearEndsImmediatelyBeforeCeasingCanadianResidence:false,payments:[],review:'reviewed-complete-prior-election-and-current-payment-classifications'},evidenceRef:'synthetic'}}
test('TX07 reviewed GRE and QDT use graduated federal brackets without personal credits',()=>{const expected=q({...input,year:2026}).before.federalCents;for(const [t3Code,key,statusFacts] of [['903','greAppliesForPeriod',gre()],['904','qdtAppliesForPeriod',qdt()]]){const r=quoteTrustFederalBase({...trustInput,t3Code,facts:{...trustFacts,[key]:true},statusFacts});assert.equal(r.status,'conditional');assert.equal(r.federalBaseCents,expected);assert.ok(r.federalBaseCents<3300000);assert.equal(r.complete,false);}});
test('TX07 special classification needs consistent reviewed facts; recovery or missing election fails closed',()=>{const f={...trustFacts,qdtAppliesForPeriod:true};const x=qdt();x.history.priorElectorRemainsAtYearEnd=false;for(const patch of [{t3Code:'904',facts:f},{t3Code:'904',facts:f,statusFacts:x},{t3Code:'903',facts:{...trustFacts,greAppliesForPeriod:true,qdtAppliesForPeriod:true},statusFacts:gre()}]){const r=quoteTrustFederalBase({...trustInput,...patch});assert.equal(r.status,'unavailable');assert.equal(r.federalBaseCents,null);}});
test('TX07 code alone, unknown facts, code conflict and special routes never create money result',()=>{for(const patch of [{facts:undefined},{facts:{...trustFacts,qdtAppliesForPeriod:null}},{facts:{...trustFacts,specialRegimesExcluded:false}},{facts:{...trustFacts,residentThroughoutTaxPeriod:false}},{t3Code:'903'},{t3Code:'904'},{t3Code:'307'},{t3Code:'338'},{year:2027},{taxableIncomeCents:-1},{now:now+8*86400000}]){const r=quoteTrustFederalBase({...trustInput,...patch});assert.equal(r.status,'unavailable');assert.equal(r.federalBaseCents,null);assert.equal(r.actualTaxCAD,null);}});
