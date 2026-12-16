'use strict';
// Conditional facts, not verification of a real will, DTC or election.
const RULE=Object.freeze({id:'CA-ITA-248-122-GRE-QDT',version:1,lawSnapshot:'2026-03-17 (s122)',sources:['https://laws-lois.justice.gc.ca/eng/acts/I-3.3/section-122.html/page-168.html','https://laws-lois.justice.gc.ca/eng/acts/I-3.3/section-248.html?txthl=thereof','https://www.canada.ca/en/revenue-agency/services/tax/trust-administrators/t3-return/filing-trust-return/who-should-file.html','https://www.canada.ca/en/revenue-agency/services/forms-publications/publications/t4013/t3-trust-guide.html','https://www.canada.ca/content/dam/cra-arc/formspubs/pbg/t3qdt-ws/t3qdt-ws-25e.pdf'],production_eligible:false});
const exact=(o,k)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===k.length&&k.every(x=>Object.hasOwn(o,x));
const bools=(o,k)=>exact(o,k)&&k.every(x=>typeof o[x]==='boolean');
const ref=s=>typeof s==='string'&&s.trim().length>0&&s.length<=160;
const MAX=100000000000n,money=n=>Number.isSafeInteger(n)&&n>=0&&BigInt(n)<=MAX;
const fail=reason=>({schema:'canada-trust-status-review/v1',status:'unavailable',reason,rule:RULE,eligible:null,recoveryApplies:null,actualTaxCAD:null,complete:false,production_eligible:false});
const validDate=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
function assessGRE(x){
 if(!exact(x,['deathDate','periodStart','periodEndExclusive','conditions','evidenceRef'])||!ref(x.evidenceRef)||!validDate(x.deathDate)||x.periodStart!=='2026-01-01'||x.periodEndExclusive!=='2027-01-01')return fail('scope');
 const k=['aroseOnDeath','testamentaryThroughout','requiredIdentityProvidedAllReturns','firstReturnDesignation','noOtherEstateDesignation','reviewedNoOtherStatusChange'];
 if(!bools(x.conditions,k))return fail('unresolved-conditions');
 if(x.deathDate.slice(5)==='02-29')return fail('leap-day-anniversary-not-reviewed');
 const anniversary=String(Number(x.deathDate.slice(0,4))+3).padStart(4,'0')+x.deathDate.slice(4);
 if(x.deathDate>x.periodStart||anniversary<=x.periodEndExclusive&&anniversary>x.periodStart)return fail('partial-year-or-anniversary-boundary');
 const eligible=anniversary>x.periodEndExclusive&&k.every(v=>x.conditions[v]);
 return {...fail(null),status:'conditional-GRE-review',eligible,anniversary,failedConditions:k.filter(v=>!x.conditions[v]),recoveryApplies:null,note:'Calendar 2026 full-year only; boundary/split years unresolved. Identity confirmation only, no SIN collected.'};
}
function assessQDT(x){
 const keys=['scopeReview','conditions','electors','history','evidenceRef'];
 if(!exact(x,keys)||!ref(x.evidenceRef)||x.scopeReview!=='reviewed-2026-calendar-year-complete-trust-election-and-payment-history-no-GRE-overlap-assumed')return fail('scope');
 const ck=['testamentaryAroseOnDeathAtYearEnd','factuallyResidentThroughout','jointPrescribedElectionIncludedInReturn'];
 if(!bools(x.conditions,ck)||!Array.isArray(x.electors)||x.electors.length>10000)return fail('unresolved-election');
 const ek=['id','namedInInstrument','individual','dtcEligibleForBeneficiaryYear','noOtherJointElection','identityProvided'];
 const ids=new Set();
 for(const e of x.electors){if(!exact(e,ek)||!ref(e.id)||ids.has(e.id)||!ek.slice(1).every(k=>typeof e[k]==='boolean'))return fail('elector-inventory');ids.add(e.id)}
 const h=x.history,hk=['priorQDT','priorElectorRemainsAtYearEnd','yearEndsImmediatelyBeforeCeasingCanadianResidence','payments','review'];
 if(!exact(h,hk)||!hk.slice(0,3).every(k=>typeof h[k]==='boolean')||h.review!=='reviewed-complete-prior-election-and-current-payment-classifications' ||!Array.isArray(h.payments)||h.payments.length>10000)return fail('history');
 if(!h.priorQDT&&h.priorElectorRemainsAtYearEnd)return fail('inconsistent-history');
 const reasons=[];
 if(h.priorQDT&&!h.priorElectorRemainsAtYearEnd)reasons.push('122(2)(a)');
 if(h.priorQDT&&h.yearEndsImmediatelyBeforeCeasingCanadianResidence)reasons.push('122(2)(b)');
 const classes=['elector-current-or-prior','deducted-current-104-6-b','enforced-prior-deducted-104-6-b','creditor-not-beneficiary-interest','other-beneficiary-interest'];
 for(const p of h.payments){if(!exact(p,['amountCents','classification'])||!money(p.amountCents)||!classes.includes(p.classification))return fail('payment-classification');if(h.priorQDT&&p.amountCents>0&&p.classification==='other-beneficiary-interest'&&!reasons.includes('122(2)(c)'))reasons.push('122(2)(c)')}
 const recoveryApplies=reasons.length>0;
 const eligible=ck.every(k=>x.conditions[k])&&x.electors.length>0&&x.electors.every(e=>ek.slice(1).every(k=>e[k]))&&!recoveryApplies&&!h.yearEndsImmediatelyBeforeCeasingCanadianResidence;
 return {...fail(null),status:'conditional-QDT-review',eligible,recoveryApplies,recoveryReasons:reasons,note:'Loss of current election alone is not a recovery trigger; prior election history and actual payment classifications are reviewed assumptions, no real SIN or disability records collected.'};
}
// Narrow one prior year, no dividends/credits or prior distributions.
// Federal portion only: 2025 worksheet lines 1-5,14-15,22-27.
// Provincial recovery not assumed zero.
function quoteQDTFederalRecovery(x){
 const out=reason=>({...fail(reason),schema:'canada-QDT-federal-recovery/v1',conditionalFederalRecoveryCents:null,conditionalProvincialRecoveryCents:null});
 if(!exact(x,['qdtFacts','prior','evidenceRef'])||!ref(x.evidenceRef))return out('contract');
 const q=assessQDT(x.qdtFacts);if(q.status!=='conditional-QDT-review')return out('QDT-unresolved:'+q.reason);
 if(!q.recoveryApplies){if(x.prior!==null)return out('unexpected-recovery-history');return {...out(null),status:'conditional-QDT-federal-recovery',recoveryApplies:false,conditionalFederalRecoveryCents:0,conditionalProvincialRecoveryCents:0,review:q}}
 const p=x.prior;
 if(!exact(p,['year','taxableIncomeCents','federalTaxPaidCents','provincialTaxPaidCents','review'])||p.year!==2025||![p.taxableIncomeCents,p.federalTaxPaidCents,p.provincialTaxPaidCents].every(money)||p.review!=='reviewed-2025-first-and-only-prior-QDT-year-no-prior-recovery-no-prior-distributions-no-gross-up-credits-AMT-other-tax-or-assessment-adjustments-assumed')return out('prior-year-scope');
 const taxable=BigInt(p.taxableIncomeCents),fed=BigInt(p.federalTaxPaidCents),prov=BigInt(p.provincialTaxPaidCents),top=(taxable*33n+50n)/100n;
 if(fed+prov>taxable||fed>top)return out('inconsistent-prior-tax');
 return {...out(null),status:'conditional-QDT-federal-recovery',recoveryApplies:true,conditionalFederalRecoveryCents:Number(top-fed),conditionalProvincialRecoveryCents:null,worksheet:{line1:p.taxableIncomeCents,line2:p.federalTaxPaidCents,line3:p.provincialTaxPaidCents,line5:Number(taxable-fed-prov),line6:0,line14:p.taxableIncomeCents,line15:Number(top),line22:Number(top),line25:p.federalTaxPaidCents,line27:Number(top-fed)},review:q,note:'Federal-only candidate for 2026 using 2025 worksheet; provincial recovery, multi-year history, credits and distributions unresolved. No actual liability or filing.'};
}
module.exports={assessGRE,assessQDT,quoteQDTFederalRecovery,RULE};
