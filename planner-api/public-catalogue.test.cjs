'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const d=require('./public-catalogue.json'),{validatePublicCatalogue,projectPublicForm}=require('./public-catalogue.cjs');
const flat=g=>g.flatMap(t=>t.categories.flatMap(c=>c.organizations.flatMap(o=>o.products)));
test('all canonical candidates and counts reconcile',()=>assert.deepEqual(validatePublicCatalogue(d),d.coverage));
test('every form retains every candidate in both modes',()=>{
 for(const f of d.forms){const a=flat(projectPublicForm(f).groups),b=projectPublicForm(f,'direction').branches.flatMap(x=>flat(x.groups));assert.equal(a.reduce((n,r)=>n+r.occurrences,0),f.products.reduce((n,r)=>n+r.occurrences,0));assert.deepEqual([...new Set(a.map(x=>x.productId))].sort(),[...new Set(b.map(x=>x.productId))].sort());}
});
test('federal corporate cash grouping has CAD, USD and multiple organization categories',()=>{
 const f=d.forms.find(x=>x.id==='lf_federal_corporation_cbca'),g=projectPublicForm(f).groups;
 for(const cur of ['CAD','USD']){const t=g.find(x=>x.type==='Chequing (Cash) · '+cur);assert(t);assert(t.categories.some(x=>x.category==='Брокеры'));assert(t.categories.some(x=>x.category==='Биржи'));assert(t.categories.some(x=>x.category==='Банки'));}
});
test('no private fields or production eligibility, unknown rejected',()=>{const x=structuredClone(d);x.forms.find(f=>f.products.length).products[0].balance=100;assert.throws(()=>validatePublicCatalogue(x));assert.throws(()=>projectPublicForm(d.forms[0],'bad'));});
test('retains reference and empty forms, does not fabricate products',()=>{assert(d.forms.some(x=>x.referenceOnly));assert(d.forms.some(x=>x.products.length===0));for(const f of d.forms.filter(x=>!x.products.length))assert.deepEqual(projectPublicForm(f).groups,[]);});
