'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {projectLegalCodes}=require('./legal-codes.cjs');
const crosswalk=require('./legal-crosswalk.json'),catalogue=require('./public-catalogue.json');
const sources={NUANS:require('../catalogues/nuans.json'),ELF:require('../catalogues/elf.json'),'REQ-QC':require('../catalogues/req-qc.json'),T3:require('../catalogues/t3.json')};
test('all official source records retained and no fabricated form code',()=>{
 const x=projectLegalCodes(crosswalk,catalogue,sources);assert.equal(x.coverage.records,Object.values(sources).reduce((n,s)=>n+s.rows.length,0));assert.equal(x.coverage.forms,catalogue.forms.length);
 assert.equal(x.coverage.mappedCodes+x.coverage.unassignedCodes,x.coverage.uniqueCodes);assert.equal(x.coverage.linkedForms+x.coverage.unlinkedForms,x.coverage.forms);
 assert.equal(x.production_eligible,false);assert.deepEqual(x.forms.find(f=>f.id==='lf_individual_natural_person').officialCodeKeys,[]);
 const f=x.forms.find(f=>f.id==='lf_federal_corporation_cbca');assert(f.officialCodeKeys.includes('NUANS:FED|CBCA'));assert(f.officialCodeKeys.includes('ISO:20275:CA|UDLA'));
});
test('new official code remains visible in reference index without inferred applicability',()=>{
 const s=structuredClone(sources);s.NUANS.rows.push({...s.NUANS.rows[0],code:'SYNTHETIC_TEST_ONLY'});
 const x=projectLegalCodes(crosswalk,catalogue,s);const row=x.codes.find(r=>r.code==='SYNTHETIC_TEST_ONLY');assert.equal(row.mappingStatus,'unassigned-reference');assert(!x.forms.some(f=>f.officialCodeKeys.includes(row.key)));
});
test('stale crosswalk, duplicate form and invented code fail closed',()=>{
 const x=structuredClone(crosswalk);x.forms[0].keys=['NO:SUCH|CODE'];assert.throws(()=>projectLegalCodes(x,catalogue,sources));
 const y=structuredClone(crosswalk);y.forms[0].id=y.forms[1].id;assert.throws(()=>projectLegalCodes(y,catalogue,sources));
});

test('every legal identifier has one source role, not a new tax subject',()=>{
 const x=projectLegalCodes(crosswalk,catalogue,sources),byId=new Map(catalogue.forms.map(f=>[f.id,f]));
 assert.equal(x.conditionCoverage.classifiedCodes,x.coverage.uniqueCodes);
 assert.equal(x.conditionCoverage.trustReportingConditions,48);
 assert.equal(x.conditionCoverage.identityContextCodes,584);
 assert.equal(x.conditionCoverage.unassignedCodes,153);
 assert.equal(x.conditionCoverage.actualLiabilityComplete,false);
 for(const c of x.codes){
  const owner=x.forms.find(f=>f.officialCodeKeys.includes(c.key));
  assert.equal(c.condition.formId,owner?.id??null);
  assert.equal(c.condition.referenceOnly,owner?byId.get(owner.id).referenceOnly:null);
  assert.equal(c.condition.taxRelevant,c.records[0].kind==='T3');
  assert.equal(c.condition.independentTaxSubject,false);
  assert.equal(c.condition.actualTaxCAD,null);
  assert.equal(c.condition.applicability,c.records[0].kind==='T3'?'unresolved':'identity-context');
 }
 assert.equal(x.forms.filter(f=>f.taxIdentity.selectionRole==='scenario-candidate').length,132);
 assert.equal(x.forms.filter(f=>f.taxIdentity.selectionRole==='reference-only').length,218);
 assert.equal(x.forms.filter(f=>f.taxIdentity.codeEvidence==='unlinked').length,46);
 assert.ok(x.forms.every(f=>f.taxIdentity.actualTaxCAD===null&&f.taxIdentity.applicability==='unresolved'));
});
test('conflicting source roles for a code are rejected before publication',()=>{
 const s=structuredClone(sources);s.T3.rows.push({...s.NUANS.rows[0]});
 assert.throws(()=>projectLegalCodes(crosswalk,catalogue,s),/unreviewed legal code source role/);
});
