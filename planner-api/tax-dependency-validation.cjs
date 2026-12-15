'use strict';
// Design-time validation only. Never evaluates or activates tax rules.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const requiredRegions=['FED','AB','BC','MB','NB','NL','NS','NT','NU','ON','PE','QC','SK','YT'];
const requiredDomains=Array.from({length:20},(_,i)=>'T'+String(i).padStart(2,'0'));
function uniqueStrings(a,label){
 assert(Array.isArray(a)&&a.every(x=>typeof x==='string'&&x.trim()===x&&x.length),label);
 assert.equal(new Set(a).size,a.length,label+' duplicates');return new Set(a);
}
function sameSet(a,b,label){assert.equal(a.size,b.size,label+' count');for(const x of a)assert(b.has(x),label+' missing '+x)}
function blobSha(raw){return crypto.createHash('sha1').update('blob '+raw.length+'\0').update(raw).digest('hex')}
function validateMap(map,crosswalkRaw){
 assert.equal(map.schema,'canada-tax-dependency-map/v1');
 assert.equal(map.production_eligible,false);
 assert.equal(map.coverage.baseline.tax_only_complete,false);
 sameSet(uniqueStrings(map.jurisdictions,'jurisdictions'),new Set(requiredRegions),'jurisdictions');
 const cross=JSON.parse(crosswalkRaw);
 assert.equal(map.form_inventory.source_blob_sha,blobSha(crosswalkRaw),'crosswalk revision changed; reconcile before use');
 const forms=uniqueStrings(cross.forms.map(x=>x.id),'canonical forms');
 sameSet(uniqueStrings(map.form_inventory.ids,'inventory IDs'),forms,'form inventory');
 assert.equal(map.form_inventory.count,forms.size);
 const domainIds=uniqueStrings(map.nodes.map(x=>x.id),'domain IDs');
 for(const x of requiredDomains)assert(domainIds.has(x),'missing mandatory domain '+x);
 const sources=new Set(Object.keys(map.sources));
 for(const [id,s] of Object.entries(map.sources)){assert(id&&new URL(s.url).protocol==='https:'&&s.role,'source record')}
 const pending=new Map(map.nodes.map(n=>[n.id,n]));
 const seen=new Set(),order=[];let edges=0;
 for(const n of map.nodes){
  assert.equal(n.production_eligible,false);
  assert.equal(n.status,'open','design domains are not verified tax rules');
  assert(n.scope&&n.acceptance,'domain scope/gate missing');
  for(const d of uniqueStrings(n.depends_on,'dependencies '+n.id)){assert(domainIds.has(d)&&d!==n.id,'missing/self dependency '+d);edges++}
  for(const s of uniqueStrings(n.discovery_sources,'sources '+n.id))assert(sources.has(s),'unknown source '+s);
 }
 while(pending.size){
  const ready=[...pending.values()].filter(n=>n.depends_on.every(d=>seen.has(d))).sort((a,b)=>a.id.localeCompare(b.id));
  assert(ready.length,'domain dependency cycle');
  for(const n of ready){seen.add(n.id);order.push(n.id);pending.delete(n.id)}
 }
 assert(map.rule_extension.required_fields.includes('effective_from')&&map.rule_extension.required_fields.includes('scope_predicate')&&map.rule_extension.required_fields.includes('source_evidence'));
 assert(map.rule_extension.publication_gates.length>=8&&map.research_protocol.disposition.includes('reviewed_unmapped'));
 for(const k of ['unassessed','applicability_unknown','not_applicable_proven','implemented_verified','blocked_source_or_permission','regression_failed'])assert(map.coverage.states.includes(k),'missing coverage state '+k);
 return {valid:true,forms:forms.size,domains:domainIds.size,edges,sources:sources.size,order,taxOnlyComplete:false};
}
// Coverage gate for an explicitly enumerated, reviewed universe. It cannot
// certify that a source inventory is exhaustive: provenance review is separate.
function auditCoverage(expectedKeys,records,inventoryReview){
 const expected=uniqueStrings(expectedKeys,'expected coverage keys');
 const ids=uniqueStrings(records.map(r=>r.key),'coverage records');
 const missing=[...expected].filter(k=>!ids.has(k)),unexpected=[...ids].filter(k=>!expected.has(k));
 const invalid=[],open=[];
 for(const r of records){
  if(!expected.has(r.key))continue;
  if(!['implemented_verified','not_applicable_proven'].includes(r.status)){open.push(r.key);continue}
  if(!Array.isArray(r.evidence)||!r.evidence.length||!r.evidence.every(e=>e&&typeof e.authority==='string'&&e.authority.trim()&&typeof e.locator==='string'&&e.locator.trim()&&typeof e.sha256==='string'&&/^[a-f0-9]{64}$/.test(e.sha256))||!Array.isArray(r.testIds)||!r.testIds.length||!r.testIds.every(x=>typeof x==='string'&&x.trim())||!r.reviewId){invalid.push(r.key)}
 }
 const reviewed=inventoryReview?.status==='reviewed'&&typeof inventoryReview.reviewId==='string'&&!!inventoryReview.reviewId.trim()&&/^[a-f0-9]{64}$/.test(inventoryReview.manifestSha256||'')&&inventoryReview.unresolved===0;
 return {expected:expected.size,missing,unexpected,invalid,open,inventoryReviewed:!!reviewed,complete:expected.size>0&&!!reviewed&&![missing,unexpected,invalid,open].some(x=>x.length)};
}
if(require.main===module){
 const base=__dirname;
 console.log(JSON.stringify(validateMap(JSON.parse(fs.readFileSync(path.join(base,'tax-dependency-map.json'))),fs.readFileSync(path.join(base,'legal-crosswalk.json')))));
}
module.exports={validateMap,auditCoverage,blobSha};
