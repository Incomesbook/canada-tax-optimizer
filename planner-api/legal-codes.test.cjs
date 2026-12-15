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
