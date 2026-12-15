'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {projectAccountGroups,accountDirection177}=require('./account-grouping.cjs');
const make=(id,pid,group,type,extra={})=>({id,pid,group,type,...extra});
const rows=[make('cash','b','Брокеры','Cash · CAD',{privateBalance:12345}),make('bank','a','Банки','Chequing · CAD'),make('fiat','x','Биржи','Fiat wallet · CAD'),make('usd','b','Брокеры','Cash · USD'),make('margin','b','Брокеры','Margin · CAD'),make('option','b','Брокеры','Options · USD'),make('wallet','x','Биржи','Custody / wallet · USD'),make('spot','x','Биржи','Spot · CAD'),make('restricted','p036','Биржи','Margin · CAD'),make('ref','x','Биржи','Тип · вал. ?', {reference:true}),make('unknown','b','Брокеры','Тип · вал. ?')];
const ids=groups=>groups.flatMap(g=>g.categories.flatMap(c=>c.organizations.flatMap(o=>o.productIds)));
test('account-first grouping, CAD/USD distinct, category within account, no lost product',()=>{
 const r=projectAccountGroups(rows);const cash=r.groups.find(g=>g.type==='Chequing (Cash) · CAD');assert.deepEqual(cash.categories.map(c=>c.category),['Брокеры','Биржи','Банки']);assert.equal(r.groups[1].type,'Chequing (Cash) · USD');assert.deepEqual(ids(r.groups).sort(),rows.map(r=>r.id).sort());assert(!JSON.stringify(r).includes('privateBalance'));
});
test('direction grouping preserves candidate, options, bank, wallet, reference and restricted',()=>{
 const r=projectAccountGroups(rows,'direction');const b=new Map(r.branches.map(x=>[x.direction,ids(x.groups)]));assert(b.get('long').includes('cash'));assert(!b.get('short').includes('cash'));assert(!b.get('short').includes('spot'));assert(b.get('short').includes('margin'));assert(!b.get('short').includes('restricted'));assert(b.get('restricted').includes('restricted'));assert(b.get('options').includes('option'));assert(b.get('bank').includes('bank'));assert(b.get('nontrade').includes('wallet'));assert(b.get('reference').includes('ref'));assert(b.get('unknown').includes('unknown'));assert.deepEqual([...new Set([...b.values()].flat())].sort(),rows.map(x=>x.id).sort());
});
test('unconfirmed is candidate and verified evidence is side and market specific',()=>{
 assert.equal(accountDirection177(rows[4],'short'),'candidate');assert.equal(accountDirection177({...rows[4],verifiedDirections177:['short'],verifiedMarkets178:{short:['fx']}},'short'),'candidate');assert.equal(accountDirection177({...rows[4],verifiedDirections177:['short'],verifiedMarkets178:{short:['us_stk']}},'short'),'verified');
});
test('duplicate ID and malformed input fail closed',()=>{assert.throws(()=>projectAccountGroups([rows[0],rows[0]]));assert.throws(()=>projectAccountGroups([{id:'x'}]));assert.throws(()=>projectAccountGroups(rows,'other'));});
