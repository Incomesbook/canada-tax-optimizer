'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),test=require('node:test');
const {validatePersonalReference}=require('./personal-reference.cjs');
const p=__dirname,raw=fs.readFileSync(path.join(p,'personal-reviewed-reference.json')),progressive=require('./generated/progressive-reference.json');
const change=fn=>{const d=JSON.parse(raw);fn(d);return Buffer.from(JSON.stringify(d));};
test('reviewed personal parameter coverage and payroll arithmetic',()=>{const c=validatePersonalReference(raw,progressive);assert.equal(c.rows,413);assert.equal(c.sourceCount,41);assert.equal(c.production_eligible,false);});
test('private or unrecognized row fields and unsupported source hosts rejected',()=>{assert.throws(()=>validatePersonalReference(change(d=>d.rows[0].accountId='synthetic'),progressive),/row scope/);assert.throws(()=>validatePersonalReference(change(d=>Object.values(d.sources)[0].url='https://example.test/'),progressive),/source identity/);});
test('missing archive and inconsistent payroll maximum rejected',()=>{assert.throws(()=>validatePersonalReference(change(d=>d.rows.splice(d.rows.findIndex(r=>r.kind==='personal-credit-parameters'),1)),progressive),/incomplete/);assert.throws(()=>validatePersonalReference(change(d=>d.rows.find(r=>r.kind==='payroll-contributions').parameters.pension_base_max='1'),progressive),/payroll parameter reconciliation/);});
