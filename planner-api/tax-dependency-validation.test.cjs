'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {validateMap,auditCoverage}=require('./tax-dependency-validation.cjs');
const raw=fs.readFileSync(path.join(__dirname,'legal-crosswalk.json'));
const m=()=>JSON.parse(fs.readFileSync(path.join(__dirname,'tax-dependency-map.json')));
test('actual registry identity and graph',()=>{const x=validateMap(m(),raw);assert.equal(x.forms,350);assert.equal(x.domains,20);assert.equal(x.edges,118);assert.equal(x.taxOnlyComplete,false)});
for(const [name,mutate] of [
 ['missing form',x=>x.form_inventory.ids.pop()],['new form not reconciled',x=>x.form_inventory.ids.push('unknown')],
 ['duplicate form',x=>x.form_inventory.ids.push(x.form_inventory.ids[0])],
 ['changed crosswalk revision',x=>x.form_inventory.source_blob_sha='0'.repeat(40)],
 ['missing region',x=>x.jurisdictions.pop()],['missing domain',x=>x.nodes.pop()],
 ['duplicate domain',x=>x.nodes.push(x.nodes[0])],['missing dependency',x=>x.nodes[1].depends_on.push('T99')],
 ['dependency cycle',x=>x.nodes[0].depends_on.push('T19')],['missing source',x=>delete x.sources.ITA],
 ['false production claim',x=>x.production_eligible=true],['false completion claim',x=>x.coverage.baseline.tax_only_complete=true]
])test(name,()=>{const x=m();mutate(x);assert.throws(()=>validateMap(x,raw))});
const review={status:'reviewed',reviewId:'synthetic-review',manifestSha256:'a'.repeat(64),unresolved:0};
const proof={key:'synthetic',status:'implemented_verified',evidence:[{authority:'synthetic',locator:'synthetic-line',sha256:'b'.repeat(64)}],testIds:['synthetic-test'],reviewId:'synthetic-review'};
test('coverage closure rejects empty universe',()=>assert.equal(auditCoverage([],[],review).complete,false));
test('coverage closure requires independent inventory review',()=>assert.equal(auditCoverage(['synthetic'],[proof],null).complete,false));
test('coverage closure detects missing cases',()=>assert.deepEqual(auditCoverage(['synthetic','other'],[proof],review).missing,['other']));
test('coverage closure detects unresolved cases',()=>assert.equal(auditCoverage(['synthetic'],[{...proof,status:'reference_only'}],review).complete,false));
test('coverage closure detects lack of proof',()=>assert.equal(auditCoverage(['synthetic'],[{...proof,evidence:[]}],review).complete,false));
test('coverage closure rejects duplicate case',()=>assert.throws(()=>auditCoverage(['synthetic'],[proof,proof],review)));
test('coverage closure detects extra case',()=>assert.equal(auditCoverage(['synthetic'],[proof,{...proof,key:'extra'}],review).complete,false));
test('synthetic complete coverage is not production tax approval',()=>assert.equal(auditCoverage(['synthetic'],[proof],review).complete,true));
