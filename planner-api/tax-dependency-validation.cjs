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

// Design-time action/requirement trace gate. Mapping alone is never acceptance.
function validateCoordination(backlog,dependencyMap,sourceRegistry,toolRegistry,manifest,root){
 const c=backlog.project_coordination,t=c?.requirement_trace;
 assert.equal(c?.canonical_map?.owner,'planner-api/tax-research-backlog.json','canonical action map');
 assert.equal(t?.schema,'project-requirement-trace/v1','requirement trace schema');
 assert.equal(t.history_complete,false,'historical coverage not established');
 assert.equal(t.status,'mapped-not-accepted','requirement mapping is not acceptance');
 const actions=uniqueStrings(c.master_actions.map(a=>a.id),'action IDs');
 sameSet(actions,new Set(Array.from({length:16},(_,i)=>'A'+String(i+1).padStart(2,'0'))),'master action inventory');
 const tasks=uniqueStrings(backlog.tasks.map(x=>x.id),'tax task IDs'),domains=uniqueStrings(dependencyMap.nodes.map(x=>x.id),'domain IDs');
 for(const a of c.master_actions){
  assert(a.nextStep&&a.acceptance&&a.evidence&&a.gate,'action trace missing '+a.id);
  assert(['partial','open','verified','deferred'].includes(a.status),'action status '+a.id);
  const refs=uniqueStrings(a.tax_tasks,'tax tasks '+a.id);
  assert(refs.size,'empty action tax tasks '+a.id);
  for(const id of refs)assert(tasks.has(id),'unknown tax task '+id);
  for(const id of uniqueStrings(a.dependsOn,'action dependencies '+a.id))assert(actions.has(id)&&id!==a.id,'unknown/self action dependency '+id);
 }
 const pending=new Map(c.master_actions.map(x=>[x.id,x])),done=new Set();
 while(pending.size){const ready=[...pending.values()].filter(x=>x.dependsOn.every(id=>done.has(id)));assert(ready.length,'action dependency cycle');for(const x of ready){done.add(x.id);pending.delete(x.id)}}
 function checkGroups(groups,key,prefix,n){
  assert(Number.isSafeInteger(n)&&n>0&&n<=100000,'requirement count');
  const actual=uniqueStrings(groups.flatMap(g=>g[key]),key);
  sameSet(actual,new Set(Array.from({length:n},(_,i)=>prefix+String(i+1).padStart(3,'0'))),key+' inventory');
  for(const g of groups){
   assert(g[key].length,'empty requirement group');
   assert.equal(g.status,'mapped-not-accepted','unproven acceptance');
   const a=uniqueStrings(g.actions,'group action refs');assert(a.size,'missing action refs');
   for(const id of a)assert(actions.has(id),'unknown action ref '+id);
   if(key==='criteria'){
    assert(['current','current-scope-and-preservation','post-tax','post-tax-cost','separate-trading-authorization'].includes(g.phase),'missing/invalid criterion phase');
    const d=uniqueStrings(g.domains,'group domain refs');assert(d.size,'missing domain refs');
    for(const id of d)assert(domains.has(id),'unknown domain ref '+id);
   }
  }
 }
 checkGroups(t.user_groups,'requirements','U',t.user_requirements_count);
 checkGroups(t.criteria_groups,'criteria','C',t.historical_criteria_count);
 const traceFields=uniqueStrings(c.action_trace_contract?.fields,'action trace fields');
 for(const k of ['actionId','requirementIds','domainIds','taxTaskIds','dependsOn','nextStep','acceptance','sourceRefs','evidenceRefs','testIds','inputSnapshot','ruleVersion','scenarioId','resultRef','rollbackRef'])assert(traceFields.has(k),'missing trace field '+k);
 assert.equal(c.action_trace_contract.status,'required-not-fully-implemented');
 assert(actions.has(c.canonical_map.next_action.id)&&tasks.has(c.canonical_map.next_action.tax_task),'invalid next action');
 const maps=uniqueStrings(c.canonical_map.evidence_maps.map(x=>x.id),'evidence map IDs');
 for(const m of c.canonical_map.evidence_maps)assert(/^[a-f0-9]{64}$/.test(m.sha256)&&m.bytes>0&&m.lines>0,'invalid evidence snapshot');
 const inv=sourceRegistry.official_resource_inventory;
 sameSet(uniqueStrings(inv.manifest_source_ids,'source manifest IDs'),new Set(Object.keys(manifest.sources)),'source manifest inventory');
 const interfaces=uniqueStrings(sourceRegistry.official_automation_policy.interfaces.map(x=>x.id),'official interface IDs');
 for(const x of sourceRegistry.official_automation_policy.interfaces)assert(new URL(x.url).protocol==='https:'&&x.status&&x.kind,'official interface metadata');
 const routes=toolRegistry.official_service_routes;
 sameSet(uniqueStrings([...routes.CRA,...routes['Canada.ca'],...routes.other_government],'official tool routes'),interfaces,'official interface/tool parity');
 const docs=uniqueStrings(inv.historical_official_document_locators.map(x=>x.url),'official locators');
 for(const x of inv.historical_official_document_locators){const u=new URL(x.url);assert(u.protocol==='https:'&&['www.canada.ca','canada.ca','laws-lois.justice.gc.ca'].includes(u.hostname)&&!u.username&&!u.password&&!u.search&&!u.hash&&x.status==='historical-locator-candidate','invalid public locator');for(const id of uniqueStrings(x.map_ids,'locator evidence map'))assert(maps.has(id),'unknown locator evidence map')}
 const ci=inv.catalogue_artifact_inventory;
 const cataloguePaths=uniqueStrings(ci.paths,'canonical catalogue paths'),actualPaths=[];
 function catalogueWalk(rel){for(const e of fs.readdirSync(path.join(root,rel),{withFileTypes:true})){const p=rel+'/'+e.name;if(e.isDirectory())catalogueWalk(p);else if(e.isFile()&&p.endsWith('.json'))actualPaths.push(p);}}
 catalogueWalk('catalogues');catalogueWalk('planner-api');
 sameSet(cataloguePaths,uniqueStrings(actualPaths,'actual JSON catalogue paths'),'catalogue inventory');
 const rolePaths=uniqueStrings(Object.values(ci.roles).flat(),'catalogue role paths');
 sameSet(rolePaths,cataloguePaths,'catalogue role inventory');
 for(const x of ci.condition_selectors)assert(cataloguePaths.has(x.path)&&x.selector&&x.purpose,'condition catalogue reference');
 uniqueStrings(ci.condition_selectors.map(x=>x.path+'#'+x.selector),'condition catalogue identities');
 assert(ci.dedup_policy,'catalogue dedup policy');
 const adapters=uniqueStrings(inv.current_adapters.map(x=>x.path),'source adapters');
 for(const p of adapters)assert(/^(?:planner-api\/)?[a-z_]+\.py$/.test(p)&&fs.existsSync(path.join(root,p)),'missing adapter '+p);
 const tools=uniqueStrings(toolRegistry.tools.map(x=>x.id),'tool IDs');
 const plan=require('./action-map-live.js').validate(backlog).plan;
 assert(plan,'missing full leaf plan');
 for(const [id,p] of Object.entries(plan.profiles)){
  for(const f of uniqueStrings(p.owner_candidates,'owner candidates '+id))assert(fs.existsSync(path.join(root,f)),'missing owner '+f);
  for(const t of uniqueStrings(p.toolIds,'profile tools '+id))assert(tools.has(t),'unknown tool '+t);
 }
 for(const [id,p] of Object.entries(plan.plans)){
  for(const d of uniqueStrings(p.domainIds,'leaf domains '+id))assert(domains.has(d),'unknown leaf domain '+d);
  for(const t of uniqueStrings(p.taxTaskIds,'leaf tax tasks '+id))assert(tasks.has(t),'unknown leaf tax task '+t);
  const expected=new Set(dependencyMap.nodes.filter(n=>p.domainIds.includes(n.id)).flatMap(n=>n.discovery_sources));
  sameSet(uniqueStrings(p.sourceIds,'leaf sources '+id),expected,'leaf discovery sources '+id);
  assert(p.source_scope,'missing source scope '+id);
 }
 assert.equal(Object.keys(c.execution_dependency_review.leaf_contract.resolve).length,13);
 for(const ref of Object.values(c.registries))assert(fs.existsSync(path.join(root,ref)),'missing registry '+ref);
 return {valid:true,actions:actions.size,requirements:t.user_requirements_count,criteria:t.historical_criteria_count,domains:domains.size,interfaces:interfaces.size,locators:docs.size,catalogues:cataloguePaths.size,adapters:adapters.size,tools:tools.size,historyComplete:false,implementationComplete:false};
}

module.exports={validateMap,auditCoverage,blobSha,validateCoordination};
