'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {build,fetchTax,verifyBytes,validateSharedFilter,validateRefreshAttempt}=require('./build-api.cjs');
const root=path.resolve(__dirname,'..');
test('hash and length mismatch rejected',()=>{const x=Buffer.from('test');assert.throws(()=>verifyBytes(x,{path:'bad',bytes:4,sha256:'0'.repeat(64)}));});
test('verified generated index and every form preserve catalogue membership',()=>{
 const index=require('./generated/index.json'),forms=require('./generated/forms.json'),d=require('./public-catalogue.json');
 assert.equal(index.production_eligible,false);assert.equal(index.decision_ready,false);assert.equal(index.financial.selectableForms,d.forms.filter(x=>!x.referenceOnly).length);assert.equal(forms.forms.length,d.forms.length);
 const flat=g=>g.flatMap(t=>t.categories.flatMap(c=>c.organizations.flatMap(o=>o.products)));
 for(let i=0;i<d.forms.length;i++){const f=forms.forms[i],original=d.forms[i];assert.equal(f.id,original.id);const a=flat(f.account),b=f.direction.flatMap(x=>flat(x.groups));assert.deepEqual([...new Set(a.map(x=>x.productId))].sort(),original.products.map(x=>x.id).sort());assert.deepEqual([...new Set(b.map(x=>x.productId))].sort(),original.products.map(x=>x.id).sort());}
 for(const r of [index.classification.manifest,...index.classification.artifacts,index.financial.source,index.financial.projections,index.tax.progressiveReference,index.tax.progressiveReference.reviewedQc,index.tax.personalReference,index.tax.corporateReference,index.tax.statutoryCalculation,index.classification.formCodeMapping.source,index.classification.formCodeMapping.index,index.contract])verifyBytes(fs.readFileSync(path.join(root,r.path)),r);
 assert.deepEqual(index.classification.refreshAttempt,require('../catalogues/manifest.json').refreshAttempt);
 assert.match(index.tax.commit,/^[a-f0-9]{40}$/);assert.equal(index.tax.calculationEngine,'partial-statutory-component');assert.equal(index.tax.statutoryCalculation.production_eligible,false);assert.deepEqual(index.tax.statutoryCalculation.additionalEntrypoints,['quoteAnnualPension','quoteFederalBpa']);assert.equal(index.tax.progressiveReference.bracketCrosscheck.matched,28);assert.deepEqual(index.tax.progressiveReference.missingRegions,[]);assert.equal(index.tax.personalReference.coverage.rows,require('./personal-reviewed-reference.json').rows.length);assert.deepEqual(index.tax.personalReference.coverage.automaticRefreshKinds,['registered-plan-limit','payroll-contributions','personal-credit-parameters']);assert.equal(index.tax.personalReference.coverage.automaticRefresh,false);assert.equal(index.tax.corporateReference.coverage.rows,114);assert.equal(index.tax.corporateReference.coverage.regionalRates,13);assert.deepEqual(index.tax.corporateReference.coverage.automaticRefreshKinds,['corporate-rates','corporate-regional-rates','corporate-business-limit','corporate-small-schedule']);
});
test('exact pinned source rebuild is byte reproducible and tampered tax evidence rejected',{skip:process.env.PLANNER_TEST_ONLINE!=='1'},()=>{
 const index=require('./generated/index.json'),tax=fetchTax(index.tax.commit),b=build(root,tax);
 assert.deepEqual(b.index,index);assert.deepEqual(b.formBytes,fs.readFileSync(path.join(root,'planner-api/generated/forms.json')));assert.deepEqual(b.progressiveBytes,fs.readFileSync(path.join(root,'planner-api/generated/progressive-reference.json')));assert.deepEqual(b.legalCodesBytes,fs.readFileSync(path.join(root,'planner-api/generated/legal-codes.json')));
 const corrupt=Buffer.concat([tax.client,Buffer.from(' ')]);assert.throws(()=>build(root,{...tax,client:corrupt}),/integrity mismatch/);
});

test('one shared filter uses verified source IDs and the same public catalogue without duplicated selection state',()=>{
 const c=require('./contract.json'),m=require('../catalogues/manifest.json'),index=require('./generated/index.json'),f=validateSharedFilter(c,m);
 assert.deepEqual(index.consumers,c.consumers);assert.equal(f.dimensions.length,9);assert.equal(new Set(f.dimensions.map(x=>x.id)).size,9);
 for(const change of [x=>x.shared_filter.dimensions.push(x.shared_filter.dimensions[0]),x=>x.shared_filter.dimensions[0].sources.push('UNKNOWN'),x=>x.shared_filter.private_selection_upload=true,x=>x.consumers.push('duplicate_filter'),x=>x.shared_filter.forms.identity='name']){const d=structuredClone(c);change(d);assert.throws(()=>validateSharedFilter(d,m),/shared filter/);}
});

test('classification retention must be explicit, bounded and never refresh old timestamps',()=>{const m={checkedUtc:'2026-12-15T12:00:00Z',sources:{EMPLOYMENT:{},'CRA-PROGRESSIVE':{}}};assert.equal(validateRefreshAttempt(m),null);const a={status:'retained-last-verified',reason:'EMPLOYMENT-transient-timeout',attemptedUtc:'2026-12-15T13:00:00Z',retainedCheckedUtc:m.checkedUtc,retainedCommit:'a'.repeat(40),failedSources:['EMPLOYMENT']};m.refreshAttempt=a;assert.deepEqual(validateRefreshAttempt(m),a);for(const patch of [{failedSources:['OTHER']},{retainedCheckedUtc:'2026-12-15T13:00:00Z'},{attemptedUtc:'2026-12-18T00:00:00Z'},{retainedCommit:'bad'},{status:'fresh'}])assert.throws(()=>validateRefreshAttempt({...m,refreshAttempt:{...a,...patch}}),/classification retention/);});
