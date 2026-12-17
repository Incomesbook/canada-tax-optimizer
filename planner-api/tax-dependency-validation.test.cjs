'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {validateMap,auditCoverage,validateCoordination}=require('./tax-dependency-validation.cjs');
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

const coordination=()=>({b:require('./tax-research-backlog.json'),m:m(),s:require('./project-source-registry.json'),t:require('./project-tool-registry.json'),manifest:require('../catalogues/manifest.json')});
const checkCoord=x=>validateCoordination(x.b,x.m,x.s,x.t,x.manifest,path.resolve(__dirname,'..'));
test('canonical action map routes all retained requirements and source tools without claiming acceptance',()=>{
 const x=checkCoord(coordination());assert.equal(x.actions,16);assert.equal(x.requirements,104);assert.equal(x.criteria,260);assert.equal(x.interfaces,21);assert.equal(x.locators,257);assert.equal(x.catalogues,51);assert.equal(x.historyComplete,false);assert.equal(x.implementationComplete,false);
});
for(const [name,patch] of [
 ['missing user requirement',x=>x.b.project_coordination.requirement_trace.user_groups[0].requirements.pop()],
 ['duplicate historical criterion',x=>x.b.project_coordination.requirement_trace.criteria_groups[0].criteria.push(x.b.project_coordination.requirement_trace.criteria_groups[0].criteria[0])],
 ['invalid action dependency',x=>x.b.project_coordination.master_actions[0].dependsOn.push('A99')],
 ['action cycle',x=>x.b.project_coordination.master_actions[0].dependsOn.push('A16')],
 ['unknown domain reference',x=>x.b.project_coordination.requirement_trace.criteria_groups[0].domains.push('T99')],
 ['false history closure',x=>x.b.project_coordination.requirement_trace.history_complete=true],
 ['false requirement acceptance',x=>x.b.project_coordination.requirement_trace.user_groups[0].status='accepted'],
 ['lost source',x=>x.s.official_resource_inventory.manifest_source_ids.pop()],
 ['unrouted official interface',x=>x.t.official_service_routes.CRA.pop()],
 ['unknown evidence map',x=>x.s.official_resource_inventory.historical_official_document_locators[0].map_ids.push('unknown')],
 ['secret query in locator',x=>x.s.official_resource_inventory.historical_official_document_locators[0].url+='?token=synthetic'],
 ['missing catalogue',x=>x.s.official_resource_inventory.catalogue_artifact_inventory.paths.pop()],
 ['duplicate catalogue role',x=>x.s.official_resource_inventory.catalogue_artifact_inventory.roles['coordination-registries'].push('planner-api/contract.json')],
 ['unknown condition catalogue',x=>x.s.official_resource_inventory.catalogue_artifact_inventory.condition_selectors[0].path='missing.json'],
 ['missing adapter',x=>x.s.official_resource_inventory.current_adapters[0].path='missing.py']
])test('coordination rejects '+name,()=>{const x=structuredClone(coordination());patch(x);assert.throws(()=>checkCoord(x))});

test('cross-entity scenario stays open and references existing actions, requirements and official sources',()=>{
 const x=coordination(),c=x.b.project_coordination,q=c.cross_entity_acceptance[0],sources=x.s.official_resource_inventory.cross_entity_rule_sources;
 assert.equal(q.status,'required-not-implemented');assert.equal(q.actualTaxCAD,null);assert.equal(q.actualNetCashCAD,null);
 assert.ok(q.facts.includes('individual-tax-residence-timeline')&&q.facts.includes('corporation-independent-residence-timeline'));
 const actions=new Set(c.master_actions.map(a=>a.id)),reqs=new Set(c.requirement_trace.user_groups.flatMap(g=>g.requirements));
 assert.ok(q.actions.every(a=>actions.has(a)));assert.ok(q.requirements.every(a=>reqs.has(a)));
 assert.equal(new Set(sources.map(s=>s.id)).size,sources.length);assert.ok(q.sourceRefs.every(a=>sources.some(s=>s.id===a)));
 assert.ok(x.t.official_service_routes.CRA.includes(q.referenceCalculator));
});

test('single named action map contains all requirements and criteria',()=>{
 const c=coordination().b.project_coordination,t=c.requirement_trace;
 assert.equal(c.title,'Карта действий');assert.equal(c.canonical_map.owner,'planner-api/tax-research-backlog.json');
 for(const [details,groups,key,count] of [[t.requirement_details,t.user_groups,'requirements',104],[t.criterion_details,t.criteria_groups,'criteria',260]]){
  assert.equal(details.length,count);assert.deepEqual(details.map(x=>x.id).sort(),groups.flatMap(g=>g[key]).sort());
  assert.ok(details.every(x=>x.status==='mapped-not-accepted'&&typeof (x.requirement||x.criterion)==='string'&&(x.requirement||x.criterion).length>0));
 }
 const u=t.requirement_details.find(x=>x.id==='U088').requirement;
 for(const phrase of ['350','WSIB/WCB','GST/HST','AB BC MB NB NL NS NT NU ON PE QC SK YT','mandatory/conditional/voluntary','deductible/non-deductible/capital/recoverable/pass-through'])assert.ok(u.includes(phrase),phrase);
 assert.equal(c.canonical_map.acceptance_snapshot.accepted_actions,0);assert.equal(c.canonical_map.acceptance_snapshot.tax_completion_proven,false);
});

test('main objective is first and final outcome criteria are explicit',()=>{
 const b=coordination().b;assert.equal(Object.keys(b)[0],'MAIN_OBJECTIVE');
 assert.equal(b.MAIN_OBJECTIVE,b.project_coordination.objective);
 assert.match(b.MAIN_OBJECTIVE,/МАКСИМАЛЬНОГО ЧИСТОГО ДЕНЕЖНОГО ОСТАТКА/);
 const g=b['КОНЕЧНЫЙ РЕЗУЛЬТАТ — КРИТЕРИИ ЗАВЕРШЕНИЯ'];assert.equal(g.length,8);
 assert.deepEqual(g.map(x=>x.id),Array.from({length:8},(_,i)=>'G0'+(i+1)));
 assert.ok(g.every(x=>x.status==='required-not-accepted'));
});

test('numbered action hierarchy is unique, complete and generated view is reproducible',()=>{
 const {render,stats,validateHierarchy}=require('./render-action-map.cjs'),b=coordination().b,c=b.project_coordination;
 const actions=c.master_actions;assert.equal(actions.length,16);assert.equal(validateHierarchy(actions),16+actions.reduce((n,a)=>n+a.children.length+a.children.reduce((m,g)=>m+g.children.length,0),0));
 const ids=actions.flatMap(a=>a.children.flatMap(g=>g.children.map(x=>x.number)));assert.equal(new Set(ids).size,ids.length);assert.ok(ids.length>=129);
 const x=stats({children:actions});assert.equal(x.total+x.deferred,ids.length);assert.equal(x.total,x.verified+x.partial+x.open);
 assert.equal(fs.readFileSync(path.join(__dirname,'..','Карта действий.md'),'utf8'),render());
 assert.ok(c.requirement_trace.requirement_details.some(x=>x.id==='U089'&&x.requirement.includes('Git')));
 assert.ok(c.requirement_trace.requirement_details.some(x=>x.id==='U090'&&x.requirement.includes('ОДИН')||x.id==='U090'&&x.requirement.includes('один раз')));
 assert.ok(b['ПРИОРИТЕТ — ПОЛНАЯ АВТОМАТИЗАЦИЯ'].includes('БЕЗ БЕСКОНЕЧНОГО НАКОПЛЕНИЯ'));
});
test('colour rollup counts verified leaves only, excludes deferred, half is red',()=>{
 const {stats,acceptedStatus}=require('./render-action-map.cjs'),state=(...status)=>stats({children:status.map(status=>({status}))}).state;
 assert.equal(state('verified','verified'),'verified');
 assert.equal(state('verified','open'),'open');
 assert.equal(state('verified','verified','partial'),'partial');
 assert.equal(state('partial','partial'),'open');
 assert.equal(state('verified','deferred'),'verified');
 assert.equal(state('deferred'),'deferred');
 assert.throws(()=>acceptedStatus({acceptance_status:'verified'}));
 assert.match(acceptedStatus({acceptance_status:'verified',evidence:'tested'}),/Сделано/);
 assert.match(acceptedStatus({}),/не доказано/);
});

test('live map reads canonical GitHub data and matches the generated rollup',()=>{
 const live=require('./action-map-live.js'),base=require('./render-action-map.cjs'),b=coordination().b,x=live.validate(b),z=base.stats({children:x.a});
 assert.equal(live.SOURCE,'https://raw.githubusercontent.com/Incomesbook/canada-tax-optimizer/main/planner-api/tax-research-backlog.json');
 assert.equal(live.INTERVAL,60000);for(const k of ['verified','partial','open','deferred','total','state'])assert.equal(x.stats[k],z[k]);
 assert.ok(x.ids.has('11.2.12'));assert.equal(x.ids.get('11.2').children.length,12);
 assert.equal(x.c.requirement_trace.user_requirements_count,104);
 assert.throws(()=>live.validate({...b,project_coordination:{...x.c,current_work:{active:['999']}}}));
});
test('checkpoint writer validates exact leaves, evidence and gates',()=>{
 const {apply}=require('./update-action-status.cjs'),b=structuredClone(coordination().b);
 assert.throws(()=>apply(b,{number:'11',status:'verified',note:'test',evidence:'test'}));
 assert.throws(()=>apply(b,{number:'11.2.1',status:'verified',note:'test',evidence:''}));
 assert.throws(()=>apply(b,{number:'11.2.1',status:'verified',note:'test',evidence:'test',state:'complete'}));
 const x=apply(b,{number:'11.2.1',status:'partial',note:'synthetic test',evidence:'synthetic evidence',active:['11.2.1'],state:'in-progress'});
 assert.equal(x.project_coordination.current_work.active[0],'11.2.1');assert.equal(x.project_coordination.master_actions[10].children[1].children[0].status,'partial');
});

test('every published optimizer catalogue is assigned to its corresponding section',()=>{
 const {b,s}=coordination(),c=b.project_coordination,refs=c.action_map_presentation.catalogues_by_section,inventory=s.official_resource_inventory.catalogue_artifact_inventory.paths;
 const all=Object.values(refs).flat();assert.deepEqual(all.filter(x=>x.scope==='published'&&x.url?.startsWith('https://github.com/Incomesbook/canada-tax-optimizer/blob/main/')).map(x=>x.name).sort(),inventory.slice().sort());
 assert.ok(refs['4'].some(x=>x.name.includes('legal-codes')));assert.ok(refs['12'].some(x=>x.scope==='planned'&&x.url===null));assert.ok(refs['11'].some(x=>x.scope==='linked input'));
 assert.ok(Object.keys(refs).every(k=>c.master_actions.some(a=>a.number===k)));
});

test('agent navigation has verified document and code locators, dependency waves and source roots',()=>{
 const c=coordination().b.project_coordination,n=c.action_map_presentation.agent_navigation;
 assert.ok(n.application.live_url.includes('127.0.0.1:8971'));assert.equal(n.application.five_blocks.length,5);
 assert.ok(n.documents.some(x=>x.title.includes('замечаний')&&x.sha256.length===64));assert.ok(n.local_code.some(x=>x.path.includes('official_catalogue_sync.py')));
 assert.ok(n.github_code.some(x=>x.path==='planner-api/action-map-relay.py'));assert.ok(n.order.some(x=>x.actions.includes('A11')));
 assert.ok(n.source_map.registry.includes('project-source-registry'));assert.ok(n.history_coverage.includes('недоступны'));
 assert.equal(c.action_map_presentation.monitor.github_interval_seconds,60);
});

test('catalogues have semantic labels and tax-condition tree covers all canonical domains',()=>{
 const b=coordination().b,c=b.project_coordination,p=c.action_map_presentation,d=require('./tax-dependency-map.json'),x=require('./action-map-live.js').validate(b);
 for(const ref of Object.values(p.catalogues_by_section).flat()){assert.ok(ref.title&&ref.purpose);if(ref.target)assert.ok(x.ids.has(ref.target));}
 const tree=p.tax_condition_tree;assert.deepEqual(tree.branches.flatMap(x=>x.domains.map(y=>y.id)).sort(),d.nodes.map(n=>n.id).sort());
 for(const branch of tree.branches){assert.ok(x.ids.has(branch.target));assert.ok(branch.conditions.length);for(const n of branch.domains)assert.deepEqual(n.depends_on,d.nodes.find(x=>x.id===n.id).depends_on)}
 assert.match(tree.status,/not accepted/);
});

test('condition form index and exact dependency details match the source inventory',()=>{
 const p=coordination().b.project_coordination.action_map_presentation.tax_condition_tree,d=require('./tax-dependency-map.json');
 assert.equal(p.form_review_index.length,350);assert.deepEqual(p.form_review_index.map(x=>x.id).sort(),d.form_inventory.ids.slice().sort());
 assert.deepEqual(Object.fromEntries(p.details.map(x=>[x.id,x.items])),d.dependency_detail);
 for(const n of p.branches.flatMap(x=>x.domains))assert.equal(n.scope,d.nodes.find(x=>x.id===n.id).scope);
});

test('cross-cutting agent contract binds every stage and separates map infrastructure',()=>{
 const c=coordination().b.project_coordination,contract=c.agent_execution_contract;
 assert.equal(contract.schema,'agent-execution-contract/v1');
 assert.ok(contract.requirementIds.includes('U096'));assert.equal(contract.rules.length,11);
 assert.ok(contract.rules.some(x=>x.includes('Account Hub')));assert.ok(contract.rules.some(x=>x.includes('CSS')));
 const leaves=c.master_actions.flatMap(a=>a.children.flatMap(g=>g.children));
 assert.equal(leaves.length,181);assert.ok(leaves.every(x=>['application','map_support','project_governance'].includes(x.work_scope)));
 assert.equal(leaves.find(x=>x.number==='15.1.3').work_scope,'application');
 assert.equal(leaves.find(x=>x.number==='15.2.2').work_scope,'map_support');
 assert.ok(c.master_actions.find(a=>a.id==='A14').dependsOn.includes('A12'));
 assert.ok(require('./render-action-map.cjs').render().includes(contract.title));
});
test('next leaf dependency design contains no missing references or cycles',()=>{
 const c=coordination().b.project_coordination,leaves=c.master_actions.flatMap(a=>a.children.flatMap(g=>g.children)),ids=new Set(leaves.map(x=>x.number));
 const entries=c.execution_dependency_review.next_leaf_dependencies;assert.equal(entries.length,3);
 const by=new Map(entries.map(x=>[x.number,x])),done=new Set(),pending=new Set();
 function visit(id){assert.ok(ids.has(id));assert.ok(!pending.has(id),'cycle '+id);if(done.has(id))return;pending.add(id);const n=by.get(id);if(n){assert.ok(n.acceptance&&n.test_plan&&n.rollback);for(const dep of n.dependsOn)visit(dep)}pending.delete(id);done.add(id)}
 for(const n of entries)visit(n.number);
 assert.equal(c.execution_dependency_review.status,'partial-not-complete');assert.equal(c.requirement_trace.history_complete,false);
});

test('full leaf plan preserves all inventory and authorization boundary',()=>{
 const b=coordination().b,p=require('./action-map-live.js').validate(b).plan;
 assert.equal(p.order.length,181);assert.equal(p.byLeaf.size,181);
 assert.ok(p.graph.edge_count>=403);assert.equal(p.graph.edges['16.1.6'].length,0);
 assert.ok(p.order.every(k=>p.plans[k].testId==='PLAN-'+k));
});
for(const [name,mutate] of [
 ['missing leaf',r=>delete r.candidate_graph.edges['1.1.1']],
 ['cycle',r=>{r.candidate_graph.edges['1.1.1'].push('16.1.1');r.candidate_graph.edge_count++}],
 ['unauthorized prerequisite',r=>{r.candidate_graph.edges['1.1.1'].push('16.1.6');r.candidate_graph.edge_count++}],
 ['missing test',r=>delete r.leaf_plan['1.1.1']],
 ['unknown profile',r=>r.leaf_plan['1.1.1'].profile='unknown'],
 ['false accepted map',r=>r.map_readiness.status='accepted']
])test('leaf graph rejects '+name,()=>{const b=structuredClone(coordination().b);mutate(b.project_coordination.execution_dependency_review);assert.throws(()=>require('./action-map-live.js').validate(b))});
test('leaf trace rejects unknown target',()=>{const b=structuredClone(coordination().b);b.project_coordination.requirement_trace.requirement_details[0].planned_leaf_ids=['999'];assert.throws(()=>require('./action-map-live.js').validate(b))});

test('candidate readiness uses full ancestor closure and excludes deferred work',()=>{
 const p=require('./action-map-live.js').validate(coordination().b).plan;
 assert.ok(p.ready.includes('15.1.3'));assert.ok(!p.ready.includes('4.1.3'));assert.ok(!p.ready.includes('16.1.6'));
 assert.ok(p.blockers.get('4.1.3').includes('15.1.3'));
 for(const k of p.ready){assert.equal(p.blockers.get(k).length,0);for(const j of p.peers(k))assert.ok(!p.profiles[p.plans[j].profile].owner_candidates.some(f=>p.profiles[p.plans[k].profile].owner_candidates.includes(f)))}
});

test('independent audit has every supplied link and obligation, no silent acceptance',()=>{
 const b=coordination().b,p=require('./action-map-live.js').validate(b).plan;
 assert.equal(p.auditById.size,25);assert.equal(p.audit.links.length,34);
 assert.ok(p.auditByLeaf.get('15.1.3').includes('AUD-18'));assert.ok(p.auditByLeaf.get('15.1.3').includes('AUD-19'));
 const copy=structuredClone(b);copy.project_coordination.execution_dependency_review.leaf_plan['15.1.3'].audit_obligations=[];
 assert.throws(()=>require('./action-map-live.js').validate(copy),/audit coverage/);
});
test('audit acceptance blocks verified transition and requires actual evidence and correct owner',()=>{
 const {apply}=require('./update-action-status.cjs'),b=structuredClone(coordination().b),request={number:'15.1.3',status:'verified',note:'synthetic',evidence:'synthetic'};
 assert.throws(()=>apply(b,request),/open audit obligations/);
 assert.throws(()=>apply(b,{...request,status:'partial',auditUpdates:[{id:'AUD-18',status:'accepted'}]}),/owning leaf/);
 assert.throws(()=>apply(b,{...request,status:'partial',auditUpdates:[{id:'AUD-19',status:'accepted'}]}),/evidence/);
});
test('audit graph rejects missing or cyclic predecessors and unsupported acceptance',()=>{
 const live=require('./action-map-live.js');
 for(const mode of ['missing','cycle','accepted']){const b=structuredClone(coordination().b),r=b.project_coordination.execution_dependency_review.leaf_plan['15.1.3'].audit_obligations[0];
 if(mode==='missing')r.prerequisite_audit_ids.push('AUD-99');if(mode==='cycle')r.prerequisite_audit_ids.push(r.id);if(mode==='accepted')r.status='accepted';
 assert.throws(()=>live.validate(b));}
});

test('new leaf acceptance requires ancestor closure and structured actual evidence',()=>{
 const {apply}=require('./update-action-status.cjs'),fresh=()=>structuredClone(coordination().b),req={status:'verified',note:'synthetic fixture',evidence:'synthetic fixture'};
 assert.throws(()=>apply(fresh(),{...req,number:'11.2.12'}),/open leaf predecessors/);
 assert.throws(()=>apply(fresh(),{...req,number:'6.1.1'}),/structured leaf acceptance evidence/);
 const b=apply(fresh(),{...req,number:'6.1.1',acceptanceEvidence:{source:'fixture',snapshot:'fixture',expected:'fixture',observed:'fixture',review:'fixture',rollback:'fixture',testIds:['fixture']}});
 assert.equal(require('./action-map-live.js').validate(b).ids.get('6.1.1').status,'verified');
 assert.throws(()=>apply(fresh(),{...req,number:'16.1.6'}),/separate authorization/);
});

test('informational audit relations do not impose unrelated acceptance blockers',()=>{
 const p=require('./action-map-live.js').validate(coordination().b).plan;
 assert.ok(p.auditByLeaf.get('15.1.3').includes('AUD-04'));
 assert.deepEqual(p.auditPending('15.1.3').slice().sort(),['AUD-18','AUD-19']);
 assert.ok(p.auditPending('15.1.2').includes('AUD-04'));
 const b=structuredClone(coordination().b);b.project_coordination.execution_dependency_review.leaf_plan['15.1.2'].audit_obligations[0].gating_leaf_ids.push('16.1.6');
 assert.throws(()=>require('./action-map-live.js').validate(b),/audit gate scope/);
});

test('revised map preserves old evidence but blocks narrow or audit-open predecessors',()=>{
 const v=require('./action-map-live.js').validate(coordination().b),p=v.plan;
 assert.equal(v.ids.get('7.1.1').status,'verified');assert.ok(!p.effectiveVerified.includes('7.1.1'));
 assert.equal(v.ids.get('14.1.2').status,'verified');assert.ok(p.auditPending('14.1.2').length);assert.ok(!p.effectiveVerified.includes('14.1.2'));
 assert.ok(p.blockers.get('16.1.1').includes('14.1.2'));
 assert.equal(p.effectiveVerified.length,15);
});
test('phase barriers and historical additions remain distinct from implementation',()=>{
 const b=coordination().b,r=b.project_coordination.execution_dependency_review,p=require('./action-map-live.js').validate(b).plan;
 assert.equal(p.graph.edge_count,508);assert.equal(Math.max(...p.levels.values())+1,33);
 for(const [k,ds] of Object.entries(r.semantic_review.edge_additions))for(const d of ds)assert.ok(p.graph.edges[k].includes(d));
 for(const k of ['9.1.1','9.1.2','9.1.3','9.1.4']){const seen=new Set(),todo=[...p.graph.edges[k]];while(todo.length){const d=todo.pop();if(seen.has(d))continue;seen.add(d);todo.push(...p.graph.edges[d]);}assert.ok(r.phase_acceptance_contract.pre_A09_required.every(d=>seen.has(d)));}
 assert.equal(r.history_reconciliation.archive_verification.unique_blobs,459);
 assert.equal(r.map_readiness.status,'not-accepted');
 const copy=structuredClone(b);copy.project_coordination.execution_dependency_review.phase_acceptance_contract.pre_A09_required.push('9.2.1');
 assert.throws(()=>require('./action-map-live.js').validate(copy),/phase gate waits for A09/);
});
test('deferred execution cannot be unlocked through an intermediate status',()=>{
 const {apply}=require('./update-action-status.cjs'),b=structuredClone(coordination().b),req={number:'16.1.6',note:'fixture',evidence:'fixture'};
 for(const status of ['partial','open','verified'])assert.throws(()=>apply(b,{...req,status}),/separate authorization/);
 const leaf=b.project_coordination.master_actions.flatMap(a=>a.children.flatMap(g=>g.children)).find(x=>x.number==='16.1.6');leaf.status='partial';
 assert.throws(()=>require('./action-map-live.js').validate(b),/separate authorization/);
});
test('history and independent review cannot be declared complete without evidence',()=>{
 const live=require('./action-map-live.js'),b=structuredClone(coordination().b),c=b.project_coordination,r=c.execution_dependency_review;
 c.requirement_trace.history_complete=true;c.requirement_trace.leaf_trace_policy.history_complete=true;
 assert.throws(()=>live.validate(b),/history completion evidence/);
 c.requirement_trace.history_complete=false;c.requirement_trace.leaf_trace_policy.history_complete=false;r.candidate_graph.status='semantic-reviewed';
 assert.throws(()=>live.validate(b),/independent semantic review evidence/);
});

test('one visible decimal numbering and source-backed legal form grouping',()=>{
 const b=coordination().b,live=require('./action-map-live.js'),v=live.validate(b),p=b.project_coordination.action_map_presentation,g=p.legal_form_grouping,md=require('./render-action-map.cjs').render();
 assert.equal(live.displayNumber('A01/A09/A16; TX01; CRA:T3'),'1/9/16; TX01; CRA:T3');
 assert.ok(!/^### \d+\. .* \(A\d{2}\)$/m.test(md));assert.ok(!/\| \d+ \/ A\d{2} \|/.test(md));
 assert.ok(md.includes(g.title));assert.equal(g.icons.length,10);assert.equal(g.surfaces.length,3);
 assert.ok(v.plan.byLeaf.get('13.1.5').U.includes('U097'));
 const x=structuredClone(b);x.project_coordination.action_map_presentation.legal_form_grouping.icons[0].target='999';assert.throws(()=>live.validate(x),/Grouping target/);
});

test('grouping and cost acceptance include exact predecessors and warm evidence is not full acceptance',()=>{
 const b=coordination().b,p=require('./action-map-live.js').validate(b).plan,r=b.project_coordination.execution_dependency_review;
 for(const [k,ds] of Object.entries(r.semantic_review.grouping_review.added_edges))for(const d of Object.keys(ds))assert.ok(p.graph.edges[k].includes(d));
 const x=b.project_coordination.action_map_presentation.legal_form_grouping.source.dom_evidence;
 assert.deepEqual(x.icon_cards,{catalogue:350,compare:350,owner:350,icons_each:10,bad_card_count:0});
 assert.equal(x.cold_offline_recovery,'not-tested');assert.equal(r.map_readiness.status,'not-accepted');
});

test('U098 ownership solver and unresolved map acceptance are traceable without promotion',()=>{
 const b=coordination().b,c=b.project_coordination,r=c.execution_dependency_review,v=require('./action-map-live.js').validate(b);
 const u=c.requirement_trace.requirement_details.find(x=>x.id==='U098');
 assert.equal(c.requirement_trace.user_requirements_count,104);
 for(const k of ['1.1.4','1.1.5','1.3.1','1.3.2','11.2.1','11.2.8','11.2.9','11.2.12','15.1.7','15.2.4']) {
  assert.ok(u.planned_leaf_ids.includes(k));assert.ok(v.plan.byLeaf.get(k).U.includes('U098'));
  assert.ok(r.leaf_plan[k].test_and_expected.length>100);
 }
 assert.match(v.ids.get('11.2.8').evidence_or_acceptance,/branch-and-bound/);
 assert.match(v.ids.get('11.2.12').evidence_or_acceptance,/exhaustive oracle/);
 assert.equal(r.map_readiness.status,'not-accepted');assert.equal(c.requirement_trace.history_complete,false);
 assert.equal(v.ids.get('11.2.8').status,'open');
 assert.ok(require('./render-action-map.cjs').render().includes('Сертификат покрытия и результата'));
});

test('1.2.2 complete dependency projection accounts for all nodes and edges',()=>{
 const live=require('./action-map-live.js'),v=live.validate(coordination().b),p=v.plan,all=live.dependencyProjection(p);
 assert.equal(all.nodes.length,181);assert.equal(all.edges.length,508);
 assert.deepEqual(all.edges.map(([d,k])=>d+'>'+k).sort(),Object.entries(p.graph.edges).flatMap(([k,ds])=>ds.map(d=>d+'>'+k)).sort());
 for(const k of p.order){const x=live.dependencyProjection(p,k);assert.ok(x.nodes.includes(k));assert.ok(p.graph.edges[k].every(d=>x.nodes.includes(d)));assert.ok(all.reverse.get(k).every(d=>x.nodes.includes(d)));assert.ok(x.edges.every(([a,b])=>p.graph.edges[b].includes(a)))}
 assert.throws(()=>live.dependencyProjection(p,'999'));assert.equal(all.reverse.get('16.1.6').length,0);
 assert.ok(require('./render-action-map.cjs').render().includes('http://127.0.0.1:8997/#dependency-tree'));
});

test('complete ordered execution route starts with first action and ends at final gate without skipping applicable work',()=>{
 const live=require('./action-map-live.js'),v=live.validate(coordination().b),q=live.executionRoute(v);
 assert.equal(q.rows.length,180);assert.equal(new Set(q.rows.map(x=>x.number)).size,180);
 assert.equal(q.rows[0].number,'1.1.1');assert.equal(q.rows.at(-1).number,'16.1.1');assert.deepEqual(q.deferred,['16.1.6']);
 const index=new Map(q.rows.map((x,i)=>[x.number,i]));for(const row of q.rows)for(const d of v.plan.graph.edges[row.number])assert.ok(index.get(d)<index.get(row.number));
 assert.equal(q.next.number,'1.1.3');assert.ok(q.rows.filter(x=>x.status==='accepted').length===v.plan.effectiveVerified.length);
 assert.ok(q.rows.filter(x=>v.ids.get(x.number).work_scope==='application').every(x=>x.mode==='read-only-until-map-gate'));
 assert.ok(require('./render-action-map.cjs').render().includes('Порядок выполнения от первого пункта до последнего'));
});

test("extended GitHub audit prerequisites and final closure",()=>{const {b}=coordination();const e=b.project_coordination.execution_dependency_review.candidate_graph.edges;for(const [child,parents] of Object.entries({"11.2.9":["11.1.3","11.3.4"],"11.2.11":["11.3.3"],"15.1.4":["2.1.4"]}))for(const parent of parents)assert.ok(e[child].includes(parent),child+" requires "+parent);const seen=new Set();function visit(n){if(seen.has(n))return;seen.add(n);e[n].forEach(visit)}visit("16.1.1");assert.equal(seen.size,180);assert.ok(!seen.has("16.1.6"));assert.equal(b.project_coordination.requirement_trace.user_requirements_count,104)});

test("recovered business archive constraints stay mapped and deferred trading remains excluded",()=>{const {b}=coordination();const c=b.project_coordination,t=c.requirement_trace,e=c.execution_dependency_review;assert.equal(t.user_requirements_count,104);assert.equal(e.map_readiness.known_scope_gate.checks.known_requirements,104);assert.equal(e.map_readiness.known_scope_gate.checks.dag_edges,508);for(const id of ["U103","U104"])assert.ok(t.requirement_details.find(x=>x.id===id).planned_leaf_ids.length>0);assert.equal(e.history_reconciliation.recovered_archive.user_messages,42);assert.equal(e.history_reconciliation.recovered_archive.attachment_references,4)});
