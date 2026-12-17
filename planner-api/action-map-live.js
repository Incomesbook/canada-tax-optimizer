'use strict';
(function(global){
const SOURCE='https://raw.githubusercontent.com/Incomesbook/canada-tax-optimizer/main/planner-api/tax-research-backlog.json';
const INTERVAL=60000;
const REF_API="https://api.github.com/repos/Incomesbook/canada-tax-optimizer/git/ref/heads/main";
const RAW_ROOT="https://raw.githubusercontent.com/Incomesbook/canada-tax-optimizer/";
const names={verified:'Сделано',partial:'В процессе',open:'Не сделано',deferred:'Отложено'};
const colors={verified:'green',partial:'yellow',open:'red',deferred:'gray'};
function displayNumber(value){return String(value??'').replace(/\bA(0[1-9]|1[0-6])(?=\b|\.)/g,(_,n)=>String(Number(n)));}
function validateGrouping(c,ids){
 const p=c.action_map_presentation,g=p?.legal_form_grouping;if(!g)return;
 if(p.numbering_contract?.schema!=='display-number/v1'||g.schema!=='legal-form-grouping/v1'||g.icons.length!==10||new Set(g.icons.map(x=>x.glyph)).size!==10||g.surfaces.length!==3)throw Error('Grouping contract');
 const target=x=>{if(!ids.has(x.target)||!x.label)throw Error('Grouping target '+x.target)};
 const walk=x=>{target(x);for(const v of x.children||[])walk(v)};walk(g.tree);walk(g.ownership);g.icons.forEach(target);g.surfaces.forEach(target);
 if(!['По счетам','По LONG / SHORT'].every(t=>g.tree.children.some(x=>x.label.includes(t))))throw Error('Grouping modes');
 if(g.status!=='source-and-sample-dom-verified-not-full-acceptance')throw Error('Unsupported grouping acceptance');
}
function roll(node){let s={verified:0,partial:0,open:0,deferred:0};if(Array.isArray(node.children)){for(const x of node.children){const r=roll(x);for(const k of Object.keys(s))s[k]+=r[k];}}else{if(!Object.hasOwn(s,node.status))throw Error('Неизвестный статус: '+node.number);s[node.status]++}const total=s.verified+s.partial+s.open;return {...s,total,state:!total?'deferred':s.verified===total?'verified':s.verified*2>total?'partial':'open',pct:total?100*s.verified/total:0};}
// Candidate planning graph is not evidence of implementation or legal applicability.
function validatePlan(c,ids){
 const r=c.execution_dependency_review,g=r?.candidate_graph;if(!g)return null;
 const leaves=new Map([...ids].filter(([,n])=>!n.children)),keys=[...leaves.keys()],edges=g.edges,plans=r.leaf_plan,t=c.requirement_trace,profiles=r.execution_profiles;
 const fail=m=>{throw Error('Leaf plan: '+m)};
 const equalKeys=(obj,expected)=>obj&&Object.keys(obj).length===expected.length&&expected.every(k=>Object.hasOwn(obj,k));
 if(g.schema!=='leaf-acceptance-dag/v1'||!['candidate-not-semantic-acceptance','semantic-reviewed'].includes(g.status)||!['not-accepted','accepted'].includes(r.map_readiness?.status))fail('invalid candidate status');
 const proof=r.map_readiness.acceptance_evidence,hasText=(x,keys)=>x&&keys.every(k=>typeof x[k]==='string'&&x[k].trim());
 if(!leaves.has('16.1.6')||leaves.get('16.1.6').status!=='deferred')fail('separate authorization required: trading leaf must remain deferred');
 if(g.status==='semantic-reviewed'&&(!hasText(r.semantic_review?.independent_evidence,['reviewer','snapshot','edge_digest','report','disposition'])||r.semantic_review.independent_evidence.disposition!=='accepted'))fail('independent semantic review evidence required');
 if(r.map_readiness.status==='accepted'&&(g.status!=='semantic-reviewed'||t.history_complete!==true||!hasText(proof,['snapshot','history_manifest','semantic_review','tests','publication','runtime','review'])||r.history_reconciliation?.status!=='complete'))fail('full map acceptance evidence required');
 if(!equalKeys(edges,keys)||!equalKeys(plans,keys)||g.leaf_count!==keys.length)fail('leaf inventory');
 const remaining=new Map(),down=new Map(keys.map(k=>[k,[]]));let count=0;
 for(const k of keys){
  const ds=edges[k],p=plans[k];if(!Array.isArray(ds)||new Set(ds).size!==ds.length||ds.some(d=>d===k||!leaves.has(d)||leaves.get(d).status==='deferred'))fail('invalid dependency '+k);
  remaining.set(k,ds.length);count+=ds.length;for(const d of ds)down.get(d).push(k);
  if(p.testId!=='PLAN-'+k||p.status!=='planned-not-executed'||typeof p.test_and_expected!=='string'||!p.test_and_expected.trim())fail('test plan '+k);
  const profile=profiles?.[p.profile];if(!profile?.owner_candidates?.length||!profile?.toolIds?.length||!profile.optimization)fail('profile '+k);
 }
 if(count!==g.edge_count)fail('edge count');
 const levels=new Map(),order=[];let wave=keys.filter(k=>remaining.get(k)===0),level=0;
 while(wave.length){const next=[];for(const k of wave){order.push(k);levels.set(k,level);for(const child of down.get(k)){remaining.set(child,remaining.get(child)-1);if(remaining.get(child)===0)next.push(child)}}wave=next;level++}
 if(order.length!==keys.length)fail('cycle');
 const closure=new Set();function visit(k){for(const d of edges[k])if(!closure.has(d)){closure.add(d);visit(d)}}visit('16.1.1');
 if(keys.some(k=>k!=='16.1.1'&&leaves.get(k).status!=='deferred'&&!closure.has(k)))fail('final gate misses leaf');
 const byLeaf=new Map(keys.map(k=>[k,{U:[],C:[]}]));
 for(const [kind,details,n] of [['U',t.requirement_details,t.user_requirements_count],['C',t.criterion_details,t.historical_criteria_count]]){
  if(details.length!==n||new Set(details.map(x=>x.id)).size!==n)fail('trace inventory '+kind);
  for(let i=1;i<=n;i++)if(!details.some(x=>x.id===kind+String(i).padStart(3,'0')))fail('missing '+kind+i);
  for(const x of details){const targets=x.planned_leaf_ids;if(x.leaf_trace_status!=='candidate-not-accepted'||!Array.isArray(targets)||!targets.length||new Set(targets).size!==targets.length||targets.some(k=>!leaves.has(k)))fail('trace '+x.id);
   if(x.scope_disposition==='deferred-until-explicit-authorization'&&(targets.length!==1||targets[0]!=='16.1.6'))fail('deferred '+x.id);
   for(const k of targets)byLeaf.get(k)[kind].push(x.id);
  }
 }
 for(const k of keys){const a=byLeaf.get(k);if(!a.U.length&&!a.C.length)fail('untraced '+k)}
 if(!t.leaf_trace_policy?.cross_cutting_requirements?.includes('U096')||typeof t.history_complete!=='boolean'||t.leaf_trace_policy.history_complete!==t.history_complete)fail('history/cross-cutting scope');
 if(t.history_complete&&(!hasText(r.history_reconciliation?.completion_evidence,['inventory','coverage','review'])||r.history_reconciliation.status!=='complete'))fail('history completion evidence required');
 for(const q of r.next_leaf_dependencies)if(q.dependsOn.some(k=>!edges[q.number]?.includes(k)))fail('lost reviewed dependency '+q.number);
 const blockers=new Map();
 for(const k of order){const blocked=new Set();for(const d of edges[k]){if(leaves.get(d).status!=='verified')blocked.add(d);for(const b of blockers.get(d))blocked.add(b)}blockers.set(k,[...blocked]);}
 let ready=order.filter(k=>!['verified','deferred'].includes(leaves.get(k).status)&&blockers.get(k).length===0);
 const peers=k=>ready.filter(j=>j!==k&&levels.get(j)===levels.get(k)&&!profiles[plans[j].profile].owner_candidates.some(f=>profiles[plans[k].profile].owner_candidates.includes(f)));
 const audit=r.independent_audit, auditById=new Map(), auditByLeaf=new Map(keys.map(k=>[k,[]]));
 if(audit){
  if(audit.schema!=='independent-audit-attachment/v1'||!Array.isArray(audit.links)||new Set(audit.links).size!==audit.links.length||!audit.links.every(u=>typeof u==='string'&&u.startsWith('https://')))fail('audit link inventory');
  const linked=new Set();
  for(const [k,p] of Object.entries(plans))for(const a of p.audit_obligations||[]){
   if(!/^AUD-\d{2,}$/.test(a.id)||auditById.has(a.id)||a.testId!=='AUD-TEST-'+a.id.slice(4)||!a.finding||!a.acceptance_test||!a.closure_contract||!['source-state','verified-narrow','open-code-confirmed','open-audit-reported','optimization-unmeasured','accepted'].includes(a.status))fail('audit obligation '+a.id);
   if(!Array.isArray(a.related_leaf_ids)||new Set(a.related_leaf_ids).size!==a.related_leaf_ids.length||a.related_leaf_ids.some(x=>!leaves.has(x)||leaves.get(x).status==='deferred'||x===k))fail('audit relation '+a.id);
   if(!Array.isArray(a.gating_leaf_ids)||!a.gating_leaf_ids.includes(k)||new Set(a.gating_leaf_ids).size!==a.gating_leaf_ids.length||a.gating_leaf_ids.some(x=>x!==k&&!a.related_leaf_ids.includes(x)))fail('audit gate scope '+a.id);
   if(!Array.isArray(a.link_ids)||!a.link_ids.length||a.link_ids.some(i=>!Number.isInteger(i)||i<1||i>audit.links.length))fail('audit link '+a.id);
   if(a.status==='accepted'&&(!a.acceptance_evidence||['source','snapshot','testId','expected','observed','review','rollback'].some(f=>typeof a.acceptance_evidence[f]!=='string'||!a.acceptance_evidence[f].trim())))fail('audit acceptance evidence '+a.id);
   a.link_ids.forEach(i=>linked.add(i));auditById.set(a.id,{owner:k,record:a});for(const n of [k,...a.related_leaf_ids])auditByLeaf.get(n).push(a.id);
  }
  if(auditById.size!==audit.count||linked.size!==audit.links.length)fail('audit coverage');
  const visiting=new Set(),visited=new Set();
  function checkAudit(id){if(visited.has(id))return;if(visiting.has(id))fail('audit cycle '+id);visiting.add(id);const a=auditById.get(id)?.record;if(!a||!Array.isArray(a.prerequisite_audit_ids)||new Set(a.prerequisite_audit_ids).size!==a.prerequisite_audit_ids.length)fail('audit predecessor '+id);for(const dep of a.prerequisite_audit_ids){checkAudit(dep);if(a.status==='accepted'&&auditById.get(dep).record.status!=='accepted')fail('audit predecessor not accepted '+id)}visiting.delete(id);visited.add(id)}
  for(const id of auditById.keys())checkAudit(id);
 }
 const auditPending=k=>(auditByLeaf.get(k)||[]).filter(id=>auditById.get(id).record.gating_leaf_ids.includes(k)&&auditById.get(id).record.status!=='accepted');// Preserve recorded narrow evidence, but never use it as a closed predecessor if its own gates are open.
 for(const k of order){const blocked=new Set(blockers.get(k));for(const d of g.edges[k]){if(auditPending(d).length)blocked.add(d);for(const x of blockers.get(d))blocked.add(x);}blockers.set(k,[...blocked]);}
 ready=order.filter(k=>!['verified','deferred'].includes(leaves.get(k).status)&&blockers.get(k).length===0);
 const acceptanceReady=ready.filter(k=>!auditPending(k).length),effectiveVerified=order.filter(k=>leaves.get(k).status==='verified'&&!blockers.get(k).length&&!auditPending(k).length);
 const phase=r.phase_acceptance_contract;if(phase){if(!Array.isArray(phase.pre_A09_required)||!Array.isArray(phase.late_integration))fail('phase gate shape');for(const k of [...phase.pre_A09_required,...phase.late_integration])if(!leaves.has(k))fail('phase gate leaf '+k);for(const k of phase.pre_A09_required){const seen=new Set(),todo=[k];while(todo.length){const x=todo.pop();if(seen.has(x))continue;seen.add(x);if(x.startsWith('9.'))fail('phase gate waits for A09 '+k);todo.push(...g.edges[x]);}}}
 return {graph:g,plans,profiles,byLeaf,order,levels,blockers,ready,peers,audit,auditById,auditByLeaf,auditPending,acceptanceReady,effectiveVerified};
}
function validate(b){const c=b?.project_coordination,a=c?.master_actions;if(!Array.isArray(a)||!a.length||!b.MAIN_OBJECTIVE)throw Error('Неверный контракт карты');const ids=new Map();function scan(n,parent){if(!n.number||ids.has(n.number)||parent&&!n.number.startsWith(parent+'.'))throw Error('Неверный номер '+n.number);ids.set(n.number,n);if(n.children){if(!n.children.length)throw Error('Пустая группа');n.children.forEach(x=>scan(x,n.number))}else if(!Object.hasOwn(names,n.status)||!n.evidence_or_acceptance)throw Error('Неполный лист '+n.number)}a.forEach(x=>scan(x,''));validateGrouping(c,ids);for(const n of c.current_work?.active||[])if(!ids.has(n))throw Error('Неизвестный активный пункт '+n);return {c,a,ids,stats:roll({children:a}),plan:validatePlan(c,ids)};}

function dependencyProjection(plan,focus=''){
 const all=plan.order,reverse=new Map(all.map(k=>[k,[]]));
 for(const k of all)for(const d of plan.graph.edges[k])reverse.get(d).push(k);
 if(focus&&!reverse.has(focus))throw Error('unknown graph focus');
 const visit=(start,adj)=>{const seen=new Set(),todo=[start];while(todo.length){const k=todo.pop();if(seen.has(k))continue;seen.add(k);todo.push(...adj(k));}return seen};
 const shown=focus?new Set([...visit(focus,k=>plan.graph.edges[k]),...visit(focus,k=>reverse.get(k))]):new Set(all);
 const nodes=all.filter(k=>shown.has(k)),edges=nodes.flatMap(k=>plan.graph.edges[k].filter(d=>shown.has(d)).map(d=>[d,k]));
 return {nodes,edges,reverse};
}

function executionRoute(v){
 const p=v.plan;if(!p)return null;
 const numeric=(a,b)=>{const x=a.split('.').map(Number),y=b.split('.').map(Number);for(let i=0;i<Math.min(x.length,y.length);i++){if(x[i]!==y[i])return x[i]-y[i]}return x.length-y.length};
 const deferred=p.order.filter(k=>v.ids.get(k).status==='deferred'),ids=p.order.filter(k=>!deferred.includes(k)),done=new Set(),queue=[];
 while(queue.length<ids.length){const available=ids.filter(k=>!done.has(k)&&p.graph.edges[k].every(d=>done.has(d))).sort(numeric);if(!available.length)throw Error('execution route blocked by graph');const k=available[0];done.add(k);queue.push(k)}
 const accepted=new Set(p.effectiveVerified),rows=queue.map(k=>{const n=v.ids.get(k),deps=p.graph.edges[k],blocked=deps.filter(d=>!accepted.has(d)),audit=p.auditPending(k),status=accepted.has(k)?'accepted':blocked.length?'blocked':audit.length?'audit':'ready';const mode=n.work_scope==='application'&&v.c.execution_dependency_review.map_readiness.status!=='accepted'?'read-only-until-map-gate':n.work_scope==='application'?'application-gated':'map-work';return {number:k,status,mode,blocked,audit}});
 const next=rows.find(x=>!['accepted','blocked'].includes(x.status)&&x.mode==='map-work')||rows.find(x=>!['accepted','blocked'].includes(x.status))||null;
 return {rows,deferred,next};
}
if(typeof module!=='undefined'&&module.exports){module.exports={roll,validate,validatePlan,displayNumber,dependencyProjection,executionRoute,SOURCE,INTERVAL};return;}
const $=id=>document.getElementById(id),el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=displayNumber(text);if(cls)n.className=cls;return n};
let data=null,view=null,selected=null,opened=new Set(),busy=false,lastText='',lastSuccess=null,lastCommit='',registry=null;const local=location.hostname==='127.0.0.1'&&location.port==='8997';const disclosures=new Set();
function sync(msg,cls){$('sync').textContent=msg;$('sync').className='sync '+cls}
function openPath(n){const bits=n.split('.');for(let i=1;i<bits.length;i++)opened.add(bits.slice(0,i).join('.'));if(view?.ids.get(n)?.children)opened.add(n)}
function activeIds(){return new Set(view?.c.current_work?.active||[])}
function activeBranch(n){return [...activeIds()].some(x=>x===n||x.startsWith(n+'.'))}
function label(n){return n.title_ru||n.title||n.scope||n.number}
function nodeStatus(n){return n.children?roll(n).state:n.status}
function matches(n){const q=$('search').value.trim().toLowerCase(),f=$('filter').value,own=(!q||(n.number+' '+label(n)+' '+(n.id||'')).toLowerCase().includes(q))&&(f==='all'||nodeStatus(n)===f);return own||n.children?.some(matches)}
function disclosure(key,title,cls){const d=el('details',undefined,cls);d.dataset.disclosure=key;d.open=disclosures.has(key);d.append(el('summary',title));d.addEventListener('toggle',()=>{if(d.open)disclosures.add(key);else disclosures.delete(key)});return d}
function link(text,url){try{const u=new URL(url);if(u.protocol!=='https:'&&!(u.protocol==='http:'&&u.hostname==='127.0.0.1'))throw Error('scheme');const a=el('a',text);a.href=u.href;a.target='_blank';a.rel='noopener noreferrer';return a}catch{return el('span',text)}}
function jump(n){$('search').value='';$('filter').value='all';select(n);document.querySelector('[data-number="'+n+'"]')?.scrollIntoView({block:'center'})}
function targetButton(n,text){const b=el('button',text,'root-link');b.type='button';b.onclick=()=>jump(n);return b}
function catalogueMenu(number){const refs=view?.c.action_map_presentation?.catalogues_by_section?.[number]||[];if(!refs.length)return null;const d=disclosure('catalogues-'+number,'Каталоги раздела '+number+' · '+refs.length,'catalogues');const list=el('div',undefined,'catalogue-list');for(const ref of refs){const row=el('div',undefined,'catalogue-row');if(ref.url){const u=new URL(ref.url);if(u.protocol==='https:'&&u.hostname==='github.com'){const a=el('a',ref.title||ref.name);a.href=u.href;a.target='_blank';a.rel='noopener noreferrer';row.append(a)}else row.append(el('span',ref.title||ref.name))}else if(ref.target){const btn=el('button',(ref.title||ref.name)+' → '+ref.target,'catalogue-link');btn.type='button';btn.onclick=()=>{$('search').value='';$('filter').value='all';select(ref.target);document.querySelector('[data-number=\"'+ref.target+'\"]')?.scrollIntoView({block:'center'})};row.append(btn)}else row.append(el('span',ref.title||ref.name));row.append(el('small',ref.purpose||'','muted'),el('small',ref.name+' · '+ref.scope+' · '+ref.status,'muted'));list.append(row)}d.append(list);return d}
function navRefs(number){
 const nav=view?.c.action_map_presentation?.agent_navigation;if(!nav)return null;
 const docs=nav.documents.filter(x=>x.section===number),code=nav.local_code.filter(x=>x.section===number),pub=nav.github_code.filter(x=>x.section===number);
 if(!docs.length&&!code.length&&!pub.length)return null;
 const d=disclosure('refs-'+number,'Документы и код · '+(docs.length+code.length+pub.length),'catalogues');
 for(const x of [...docs,...code]){const r=el('div',undefined,'nav-row');r.append(el('span',x.title||x.role),el('code',(nav.roots[x.root]||x.root)+'\\'+x.path.replaceAll('/','\\'),'path'));if(x.policy)r.append(el('small',x.policy,'muted'));d.append(r)}
 for(const x of pub){const r=el('div',undefined,'nav-row');r.append(link(x.path,x.url));d.append(r)}return d;
}
function renderAgentNav(){
 const out=$('agent-nav'),p=view.c.action_map_presentation,n=p.agent_navigation;out.replaceChildren();if(!n)return;
 const grid=el('div',undefined,'nav-grid');
 const contract=view.c.agent_execution_contract;if(contract){let box=$('agent-contract');if(!box){box=el('section');box.id='agent-contract';$('priority').after(box)}box.replaceChildren(el('h2',contract.title),el('p',contract.scope_explanation,'note'));const ul=el('ol');for(const rule of contract.rules)ul.append(el('li',rule));box.append(ul,el('p',contract.coverage,'muted'));const refs=el('p');for(const id of contract.requirementIds){const a=link(id,'https://github.com/Incomesbook/canada-tax-optimizer/blob/main/Карта%20действий.md#карта-замечаний');refs.append(a,document.createTextNode(' '))}box.append(refs)}
 const app=disclosure('app','Приложение · где работаем');for(const [title,url] of [['Decision Workspace · 8971',n.application.live_url],['QA · 8993',n.application.qa_url],['Локальная карта · 8997',n.application.monitor_url],['Публичная карта GitHub',n.application.public_monitor]]){const r=el('p');r.append(link(title,url));app.append(r)}app.append(el('p',n.application.navigation),el('p',n.application.five_blocks.join(' → '),'muted'),el('p',n.application.scope,'muted'));grid.append(app);
 const order=disclosure('order','Порядок выполнения и юридические связи');for(const w of n.order){const r=el('div',undefined,'nav-row');r.append(el('strong',w.phase+' · '+w.title),el('p',w.why));for(const a of w.actions){const node=view.a.find(x=>x.id===a);if(node)r.append(targetButton(node.number,node.number+' · '+node.title_ru),document.createTextNode('  '))}order.append(r)}for(const text of n.rule_chain)order.append(el('p',text,'muted'));grid.append(order);
 const sources=disclosure('sources','Карта источников · первичные документы');const titles={registry:'Реестр источников',tool_registry:'Реестр инструментов',dependency_map:'Юридические зависимости T00–T19',upstream_sources:'Все upstream налоговые источники',upstream_registry:'Реестр организаций upstream',upstream_code:'Код upstream автоматизации',manifest:'Manifest каталогов',code:'Код налогового ядра и автоматизации'};
 for(const [k,u] of Object.entries(n.source_map)){const r=el('p');r.append(link(titles[k]||k,u));sources.append(r)}
 if(registry){const list=el('div',undefined,'section-list');for(const cat of registry.categories||[]){const r=el('div',undefined,'nav-row');r.append(el('strong',cat.id));for(const url of cat.official_roots||[]){const x=el('p');x.append(link(url,url));r.append(x)}list.append(r)}const loc=registry.official_resource_inventory?.historical_official_document_locators||[];const more=disclosure('source-locators','Исторические официальные документы · '+loc.length);more.append(el('p','Обнаруженные ссылки; свежесть и применимость не доказаны.','muted'));for(const x of loc){const r=el('p');r.append(link(x.url,x.url));more.append(r)}list.append(more);sources.append(list)}else sources.append(el('p','Реестр источников пока не загружен. Ссылки выше остаются доступными.','muted'));grid.append(sources);
 const docs=disclosure('docs','Документы и расположение на диске · '+n.documents.length);for(const x of n.documents){const r=el('div',undefined,'nav-row');r.append(el('strong',x.title),el('code',(n.roots[x.root]||x.root)+'\\'+x.path.replaceAll('/','\\'),'path'),el('small',x.policy+' · SHA '+x.sha256.slice(0,12)+' · снимок инвентаризации','muted'),targetButton(x.section,'К разделу '+x.section));docs.append(r)}docs.append(el('p',n.history_coverage,'tax-note'));grid.append(docs);
 const code=disclosure('code','Код автоматизации, UI и тесты · '+(n.github_code.length+n.local_code.length));const cl=el('div',undefined,'section-list');for(const x of n.github_code){const r=el('div',undefined,'nav-row');r.append(link(x.path,x.url),el('small','Раздел '+x.section,'muted'));cl.append(r)}for(const x of n.local_code){const r=el('div',undefined,'nav-row');r.append(el('strong',x.role),el('code',(n.roots[x.root]||x.root)+'\\'+x.path.replaceAll('/','\\'),'path'),targetButton(x.section,'Раздел '+x.section));cl.append(r)}code.append(cl);grid.append(code);
 const tax=p.tax_condition_tree;if(tax){const tree=disclosure('tax-conditions',tax.title+' · '+tax.branches.length+' категорий','conditions');tree.id='tax-conditions';tree.append(el('p',tax.form_rule,'tax-note'));const row=el('p');row.append(link('350 правовых форм',tax.form_catalogue),document.createTextNode(' · '),link('Канонические зависимости T00–T19',tax.source));tree.append(row);
 const form=el('select');form.id='condition-form';form.setAttribute('aria-label','Правовая форма для проверки условий');form.append(el('option','Выберите форму (350 ID)'));form.firstChild.value='';for(const f of tax.form_review_index||[]){const opt=el('option',f.id+' · '+f.registrationRegion);opt.value=f.id;form.append(opt)}const info=el('p','Выбор формы не определяет налоговую применимость.','tax-note');form.onchange=()=>{const f=tax.form_review_index.find(x=>x.id===form.value);info.textContent=f?f.id+' · '+f.registrationRegion+' · '+(f.referenceOnly?'справочная запись: требуется связанный субъект':'кандидат: требуется правовое доказательство')+' · '+f.codeStatus+'. Все категории ниже — направления проверки; применимость ещё не принята.':'Выбор формы не определяет налоговую применимость.'};tree.append(form,info);for(const branch of tax.branches){const d=disclosure('cond-'+branch.id,branch.title,'condition-branch');const ul=el('ul');for(const text of branch.conditions)ul.append(el('li',text));d.append(ul);for(const domain of branch.domains){const sub=disclosure('domain-'+domain.id,domain.id+' · '+domain.name,'condition-branch');sub.append(el('p','Зависит от: '+(domain.depends_on.join(', ')||'начальная категория'),'condition-domain'),el('p',domain.scope),el('p','Источники: '+(domain.discovery_sources||[]).join(', '),'muted'));d.append(sub)}d.append(targetButton(branch.target,'К выполнению: '+branch.target));tree.append(d)}const details=disclosure('cond-exact','Подробные группы условий из канонического графа','condition-branch');const labels={residence:'Резидентство',registered_plans:'Зарегистрированные планы',net_income_and_credits:'Доход и налоговые кредиты',cross_entity:'Межсубъектные операции',other_tax_factors:'Другие налоговые факторы'};for(const x of tax.details||[]){const sub=disclosure('exact-'+x.id,labels[x.id]||x.id,'condition-branch');const ul=el('ul');for(const v of x.items)ul.append(el('li',v));sub.append(ul);details.append(sub)}tree.append(details);tree.append(el('p','Все ветки — инвентарь проверки, а не доказанная применимость к каждой форме.','muted'));grid.append(tree)}
 const grouping=p.legal_form_grouping;
 if(grouping){const d=disclosure('legal-form-grouping',grouping.title,'catalogues');d.id='legal-form-grouping';d.append(el('p',grouping.source.live_observation,'note'),el('p',p.numbering_contract.policy,'muted'));
 const renderBranch=(x,key)=>{const k=key+'-'+x.target+'-'+x.label;if(x.children?.length){const sub=disclosure(k,x.label,'condition-branch');sub.append(targetButton(x.target,'К пункту '+x.target));if(x.detail)sub.append(el('p',x.detail,'muted'));for(const child of x.children)sub.append(renderBranch(child,k));return sub}const row=el('div',undefined,'nav-row');row.append(targetButton(x.target,x.label+' · '+x.target));if(x.detail)row.append(el('p',x.detail,'muted'));return row;};
 for(const x of grouping.surfaces)d.append(targetButton(x.target,x.label+' · '+x.target));
 d.append(renderBranch(grouping.tree,'form-tree'));const ico=disclosure('form-icons','10 иконок карточки и их смысл','condition-branch');for(const x of grouping.icons){const row=el('div',undefined,'nav-row');row.append(targetButton(x.target,x.label+' · '+x.target),el('p',x.meaning,'muted'));ico.append(row)}d.append(ico,renderBranch(grouping.ownership,'ownership-tree'),el('p',grouping.acceptance,'note'));grid.append(d);}
 out.append(grid)
}

let dependencyFocus='';
function openDependencyTree(focus=''){
 dependencyFocus=focus;const panel=$('dependency-tree');panel.hidden=false;renderDependencyTree();panel.scrollIntoView({block:'start'});
}
function renderDependencyTree(){
 const panel=$('dependency-tree');if(!view?.plan||panel.hidden)return;
 const p=view.plan,projection=dependencyProjection(p,dependencyFocus),out=$('dependency-content');
 out.replaceChildren();
 const control=el('div',undefined,'toolbar'),selectGraph=el('select');selectGraph.setAttribute('aria-label','Узел дерева зависимостей');
 const all=el('option','Все пункты');all.value='';selectGraph.append(all);
 for(const k of p.order){const o=el('option',k+' · '+label(view.ids.get(k)));o.value=k;selectGraph.append(o)}selectGraph.value=dependencyFocus;selectGraph.onchange=()=>{dependencyFocus=selectGraph.value;renderDependencyTree()};
 control.append(selectGraph,el('span',projection.nodes.length+' узлов · '+projection.edges.length+' связей · '+(Math.max(...p.levels.values())+1)+' волн всего','muted'));out.append(control,el('p','Стрелка направлена от обязательного предшественника к зависимому пункту. Это граф приёмки, не доказательство исполнения; отложенная торговля не разблокируется. Нажмите номер узла, чтобы увидеть его цепочку.','muted'));
 const grouped=new Map();for(const k of projection.nodes){const level=p.levels.get(k);if(!grouped.has(level))grouped.set(level,[]);grouped.get(level).push(k)}
 const levels=[...grouped.keys()].sort((a,b)=>a-b),coords=new Map(),ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg'),make=(tag,attrs)=>{const n=document.createElementNS(ns,tag);for(const [k,v] of Object.entries(attrs))n.setAttribute(k,String(v));return n};
 const w=levels.length*180+30,h=Math.max(1,...[...grouped.values()].map(x=>x.length))*49+56;
 svg.setAttribute('width',w);svg.setAttribute('height',h);svg.setAttribute('viewBox','0 0 '+w+' '+h);svg.setAttribute('aria-label','Направленный граф зависимостей');
 const defs=make('defs',{}),marker=make('marker',{id:'dag-arrow',markerWidth:7,markerHeight:7,refX:6,refY:3,orient:'auto',markerUnits:'strokeWidth'});marker.append(make('path',{d:'M0 0 L6 3 L0 6Z',fill:'#a99c86'}));defs.append(marker);svg.append(defs);
 levels.forEach((l,i)=>{const x=15+i*180;const heading=make('text',{x:x+5,y:19,fill:'#d7c6ac','font-size':12});heading.textContent='Волна '+l;svg.append(heading);grouped.get(l).forEach((k,j)=>coords.set(k,{x,y:32+j*49}))});
 for(const [from,to] of projection.edges){const a=coords.get(from),b=coords.get(to),x=a.x+116,y=a.y+16,xx=b.x-3,yy=b.y+16,m=(x+xx)/2;svg.append(make('path',{d:'M'+x+' '+y+' C'+m+' '+y+' '+m+' '+yy+' '+xx+' '+yy,fill:'none',stroke:'#a99c86','stroke-opacity':dependencyFocus?0.75:0.35,'stroke-width':1.2,'marker-end':'url(#dag-arrow)','data-edge':from+'>'+to}))}
 for(const k of projection.nodes){const a=coords.get(k),n=view.ids.get(k),g=make('g',{'data-dag-node':k,role:'button',tabindex:0,'aria-label':k+' '+label(n),cursor:'pointer'});const fill={verified:'#344a36',partial:'#51442d',open:'#50332d',deferred:'#383838'}[n.status];g.append(make('rect',{x:a.x,y:a.y,width:116,height:32,rx:5,fill,stroke:k===dependencyFocus?'#f0cf87':'#80715e','stroke-width':k===dependencyFocus?2:1}));const txt=make('text',{x:a.x+8,y:a.y+20,fill:'#e6d6bd','font-size':13});txt.textContent=k;const title=make('title',{});title.textContent=k+' · '+label(n);g.append(txt,title);const act=()=>{dependencyFocus=k;renderDependencyTree()};g.addEventListener('click',act);g.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();act()}});svg.append(g)}
 const scroll=el('div',undefined,'dependency-scroll');scroll.append(svg);out.append(scroll);
 const rows=el('div',undefined,'dependency-rows');
 for(const k of projection.nodes){const n=view.ids.get(k),d=disclosure('dag-row-'+k,k+' · '+label(n),'condition-branch');if(k===dependencyFocus)d.open=true;const pred=el('div',undefined,'dag-links'),succ=el('div',undefined,'dag-links');pred.append(el('strong','Зависит от: '));for(const id of p.graph.edges[k])pred.append(targetButton(id,id+' · '+label(view.ids.get(id))));if(!p.graph.edges[k].length)pred.append(el('span','нет'));succ.append(el('strong','От него зависят: '));for(const id of projection.reverse.get(k))succ.append(targetButton(id,id+' · '+label(view.ids.get(id))));if(!projection.reverse.get(k).length)succ.append(el('span','нет'));d.append(pred,succ,targetButton(k,'Открыть пункт '+k));rows.append(d)}
 out.append(rows);
}

function planDetail(n){
 const p=view.plan;if(!p||n.children)return null;const d=disclosure('leaf-plan-'+n.number,'План исполнения · '+n.number,'catalogues'),profile=p.profiles[p.plans[n.number].profile],trace=p.byLeaf.get(n.number),test=p.plans[n.number],deps=p.graph.edges[n.number];
 d.append(el('p','Проектная схема: кандидат, не доказательство исполнения.','note'));
 const dl=el('dl');const field=(k,v)=>{dl.append(el('dt',k),el('dd',v))};
 field('ID / цель',n.number+' · '+label(n));field('Замечания',trace.U.join(', ')||'—');field('Критерии',trace.C.join(', ')||'—');field('Сквозные правила',view.c.requirement_trace.leaf_trace_policy.cross_cutting_requirements.join(', '));
 const prereq=el('dd');for(const id of deps){prereq.append(targetButton(id,id+' · '+names[view.ids.get(id).status]),document.createTextNode(' '))}if(!deps.length)prereq.textContent='Нет явных предшественников';dl.append(el('dt','Зависимости'),prereq);
 const blocked=p.blockers.get(n.number),isReady=p.ready.includes(n.number);field('Допуск к приёмке',n.status==='deferred'?'Отложено: требуется отдельное разрешение':n.status==='verified'?(blocked.length||p.auditPending(n.number).length?'Сохранено узкое доказательство; строгая приёмка ещё открыта':'Подтверждено только в записанном scope'):isReady?'Предшественники подтверждены; проверить точный источник и владельца перед записью':'Открытые предшественники: '+blocked.join(', '));field('Открытые обязательства аудита',p.auditPending(n.number).join(', ')||'—');
 field('Параллельность','Волна DAG '+p.levels.get(n.number)+'; кандидаты без пересечения известных code owners в этой волне: '+(isReady?p.peers(n.number).join(', ')||'нет':'не допущено')+'; независимое чтение разрешено, перед записью проверить реальные общие ресурсы.');
 const src=el('dd');for(const f of profile.owner_candidates){src.append(link(f,'https://github.com/Incomesbook/canada-tax-optimizer/blob/main/'+f),el('br'))}dl.append(el('dt','Кандидаты владельца / источник'),src);field('Источник нормы',(test.domainIds||[]).join(', ')+' · '+(test.sourceIds||[]).join(', ')+' · '+(test.source_scope||'Проверить применимость'));
 field('Инструменты',profile.toolIds.join(', '));field('Оптимизация',profile.optimization);field('Приёмка / план теста',test.testId+' · '+test.test_and_expected);field('Rollback','Проверенный preimage или обычный Git revert; только совпадающий postimage.');
 field('Доказательства / статус',n.evidence_or_acceptance+' · '+names[n.status]+'; план теста не исполнен.');d.append(dl);
 const obligations=p.auditByLeaf.get(n.number)||[];if(obligations.length){const section=el('div',undefined,'catalogues');section.append(el('h3','Обязательства независимого аудита · '+obligations.length));for(const id of obligations){const {owner,record:a}=p.auditById.get(id),entry=disclosure('audit-'+n.number+'-'+id,id+' · '+a.status);entry.append(el('p',a.gating_leaf_ids.includes(n.number)?'Обязательное условие приёмки этого пункта':'Связанная задача; не блокирует приёмку этого пункта','muted'),el('p',a.finding),el('p','Приёмка '+a.testId+': '+a.acceptance_test),el('p','Предшественники аудита: '+(a.prerequisite_audit_ids.join(', ')||'—'),'muted'),targetButton(owner,'Владелец '+owner));for(const i of a.link_ids){const row=el('p');row.append(link('Источник '+i,p.audit.links[i-1]));entry.append(row)};if(a.evidence)entry.append(el('p',a.evidence,'muted'));section.append(entry)}d.append(section)}
 return d;
}
function renderDetail(){const n=view?.ids.get(selected),out=$('detail');out.replaceChildren();if(!n){out.append(el('p','Выберите пункт.','muted'));return}const r=roll(n);out.append(el('h2',n.number+' · '+label(n)),el('p','● '+names[nodeStatus(n)],colors[nodeStatus(n)]));if(n.children)out.append(el('p',r.verified+'/'+r.total+' принято · '+r.pct.toFixed(1)+'%','muted'));if(n.priority)out.append(el('p','Приоритет','priority'));const dl=el('dl');for(const [k,v] of [['Доказательство / критерий',n.evidence_or_acceptance||n.evidence],['Следующий шаг',n.nextStep],['Приёмка этапа',n.acceptance],['Зависимости',n.dependsOn?.join(', ')],['Налоговые задачи',n.tax_tasks?.join(', ')]]){if(v){dl.append(el('dt',k),el('dd',v));}}out.append(dl);if(n.number==='1.2.2'){const btn=el('button','Открыть полное дерево зависимостей · '+view.plan.order.length+' / '+view.plan.graph.edge_count);btn.onclick=()=>openDependencyTree();out.append(btn)}const plan=planDetail(n);if(plan)out.append(plan);const w=view.c.current_work;if(w?.active?.includes(n.number)&&w.note)out.append(el('p',w.note,'note'));const cats=catalogueMenu(n.number);if(cats)out.append(cats);const refs=navRefs(n.number);if(refs)out.append(refs)}
function select(n){selected=n;openPath(n);renderTree();renderDetail()}
function renderTree(){if(!view)return;const tree=$('tree');const scroll=window.scrollY;tree.replaceChildren();const query=!!$('search').value.trim()||$('filter').value!=='all';
 function build(n,force=false){if(!force&&!matches(n))return null;const group=Array.isArray(n.children),r=roll(n),state=nodeStatus(n);const row=el(group?'summary':'button',undefined,'node'+(selected===n.number?' selected':'')+(activeBranch(n.number)?' active':''));if(!group)row.type='button';row.append(el('span',group?'▸':'·','arrow'),el('span',n.number,'num'));const l=el('span',label(n),'label');if(n.priority)l.classList.add('priority');row.append(l,el('span','● '+names[state]+(group?' '+r.verified+'/'+r.total:''),'status '+colors[state]));row.dataset.number=n.number;
 if(!group){row.onclick=()=>select(n.number);return row}const d=el('details');if(!n.number.includes('.'))d.dataset.root=n.number;d.open=opened.has(n.number)||query;row.addEventListener('click',()=>{selected=n.number;renderDetail();tree.querySelectorAll('.selected').forEach(x=>x.classList.remove('selected'));row.classList.add('selected')});d.addEventListener('toggle',()=>{if(!query){if(d.open)opened.add(n.number);else opened.delete(n.number)}});const branch=el('div',undefined,'branch');const ownQuery=query&&((n.number+' '+label(n)+' '+(n.id||'')).toLowerCase().includes($('search').value.trim().toLowerCase()))&&$('filter').value==='all';for(const child of n.children){const x=build(child,force||ownQuery);if(x)branch.append(x)}const refs=navRefs(n.number);if(refs)branch.prepend(refs);const cats=catalogueMenu(n.number);if(cats)branch.prepend(cats);d.append(row,branch);return d;}
 for(const a of view.a){const x=build(a);if(x)tree.append(x)}if(!tree.childElementCount)tree.append(el('p','Нет подходящих пунктов.','empty'));window.scrollTo(0,scroll)}

function renderExecutionRoute(){
 const panel=$('execution-route');if(!panel||!view?.plan)return;
 const q=executionRoute(view),cfg=view.c.execution_dependency_review.execution_route;
 if(!cfg)return;
 panel.replaceChildren(el('h2','Начать работу по карте'),el('p',cfg.baseline,'note'));
 if(q.next){const n=view.ids.get(q.next.number);panel.append(el('strong','Следующее действие: '+n.number+' · '+label(n)),el('p',view.plan.plans[n.number].test_and_expected),targetButton(n.number,'Открыть следующий пункт '+n.number))}
 else panel.append(el('p','Нет следующего доступного пункта: проверить незакрытые ограничения.'));
 panel.append(el('p',cfg.rule),el('p',cfg.gate,'muted'));
 const list=disclosure('full-execution-route','Полный порядок выполнения · '+q.rows.length+' применимых пунктов','catalogues');list.id='execution-route-list';
 const state={accepted:'Принято в записанном scope',blocked:'Ждёт предшественников',audit:'Сначала открытые обязательства аудита',ready:'Можно начать проверку'};
 const mode={'map-work':'Карта / история / приёмка','read-only-until-map-gate':'Исследование без записи в приложение','application-gated':'Запись только после проверки scope и prerequisites'};
 for(const x of q.rows){const n=view.ids.get(x.number),row=el('div',undefined,'nav-row');row.dataset.routeNumber=x.number;row.append(targetButton(x.number,x.number+' · '+label(n)),el('small',state[x.status]+' · '+mode[x.mode],'muted'));if(x.blocked.length)row.append(el('small','Зависит от: '+x.blocked.join(', ')));if(x.audit.length)row.append(el('small','Аудит: '+x.audit.join(', ')));list.append(row)}
 panel.append(list,el('p','Отдельно, за пределами разрешения: '+q.deferred.join(', ')+'; не входит в рабочий маршрут.','muted'));
}

function render(b){const v=validate(b),first=!view;data=b;view=v;const c=v.c,w=c.current_work,s=v.stats;
 $('goal').textContent=b.MAIN_OBJECTIVE;$('priority').textContent=c.action_map_presentation?.automation_priority||'';$('revision').textContent='GitHub · main · '+(w?.updated_at?'статус '+new Date(w.updated_at).toLocaleString('ru-RU'):'версия '+(c.as_of||b.as_of||'—'));
 const stat=$('stats');stat.replaceChildren(el('strong',s.verified+'/'+s.total+' · '+s.pct.toFixed(1)+'% принято'));for(const k of Object.keys(names))stat.append(el('span','● '+s[k]+' '+names[k],'stat '+colors[k]));stat.append(el('span','Gate '+v.a.filter(x=>x.status==='verified').length+'/'+v.a.length,'muted'));
 const scopeRows=v.a.flatMap(a=>a.children.flatMap(g=>g.children));for(const [scope,label] of [['application','Приложение'],['map_support','Карта и порт'],['project_governance','История/доказательства']]){const rows=scopeRows.filter(l=>l.work_scope===scope);if(rows.length){const r=roll({children:rows});stat.append(el('span',label+': '+r.verified+'/'+r.total+' ('+r.pct.toFixed(1)+'%)','muted'))}}
 const bar=$('bar');bar.replaceChildren();for(const k of ['verified','partial','open']){const x=el('span');x.style.width=(s.total?100*s[k]/s.total:0)+'%';x.style.background='var(--'+colors[k]+')';bar.append(x)}
 const cur=$('current');cur.replaceChildren(el('h2',w?.state==='in-progress'?'Текущая работа':'Последняя зафиксированная точка'));
 const active=w?.active||[];for(const n of active){const x=v.ids.get(n),btn=el('button',n+' · '+label(x));btn.onclick=()=>{ $('search').value='';$('filter').value='all';select(n);document.querySelector('[data-number="'+n+'"]')?.scrollIntoView({block:'center'})};cur.append(btn,document.createTextNode(' '))}
 cur.append(el('p',w?.note||c.canonical_map?.next_action?.step||'Нет записанного текущего действия.'));cur.append(el('p','Показывает опубликованные контрольные точки, не скрытые действия чата.','muted'));if(v.plan)cur.append(el('p','Проект карты: '+v.plan.order.length+' листьев / '+v.plan.graph.edge_count+' связей; '+c.requirement_trace.user_requirements_count+' U и '+c.requirement_trace.historical_criteria_count+' C имеют плановые привязки. Строго подтверждённые с учётом предшественников и аудита: '+v.plan.effectiveVerified.length+'/'+(v.plan.order.length-1)+'. '+(c.execution_dependency_review.map_readiness.status==='accepted'?'Карта принята по записанному доказательству.':'Карта не принята: смысловая проверка и полнота истории открыты. Реализация приложения до приёмки не начинается.'),'note'));
 if(v.plan){const q=el('div');q.append(el('p','Кандидаты с подтверждёнными предшественниками (не разрешение на запись): '+v.plan.ready.length,'muted'));q.append(el('p','Из них без открытых обязательств аудита: '+v.plan.acceptanceReady.length+'; фактические тесты всё равно обязательны.','muted'));for(const k of v.plan.ready)q.append(targetButton(k,k),document.createTextNode(' '));cur.append(q)}
 if(first){selected=active[0]||v.a[0].number;openPath(selected)}if(!v.ids.has(selected))selected=v.a[0].number;renderAgentNav();renderTree();renderDetail();renderDependencyTree();renderExecutionRoute();}
 async function get(url){const r=await fetch(url,{cache:'no-store',credentials:'omit',signal:AbortSignal.timeout(20000)});if(!r.ok)throw Error('HTTP '+r.status);return r}
 async function refresh(){if(busy)return;busy=true;try{
 let sha,raw,sourceRegistry,checked,stale=false;
 if(local){const r=await get('/api/map');sha=r.headers.get('X-Map-Commit');checked=r.headers.get('X-Map-Checked');stale=r.headers.get('X-Map-Stale')==='1';if(sha!==lastCommit||!view){raw=await r.text();const sr=await get('/api/sources');if(sr.headers.get('X-Map-Commit')!==sha)throw Error('Снимок изменился при чтении');sourceRegistry=await sr.json()}}
 else{const ref=await(await get(REF_API)).json();sha=ref?.object?.sha;if(!/^[a-f0-9]{40}$/.test(sha||''))throw Error('Некорректный GitHub HEAD');if(sha!==lastCommit||!view){const responses=await Promise.all([get(RAW_ROOT+sha+'/planner-api/tax-research-backlog.json'),get(RAW_ROOT+sha+'/planner-api/project-source-registry.json')]);raw=await responses[0].text();sourceRegistry=await responses[1].json()}}
 if(!/^[a-f0-9]{40}$/.test(sha||''))throw Error('Нет проверенного commit');
 if(raw!==undefined){const parsed=JSON.parse(raw);validate(parsed);if(!Array.isArray(sourceRegistry?.categories))throw Error('Неверный реестр источников');registry=sourceRegistry;render(parsed);lastText=raw;lastCommit=sha}
 lastSuccess=new Date();$('revision').textContent='GitHub · '+sha.slice(0,12)+' · '+(view?.c.current_work?.updated_at?'контрольная точка '+new Date(view.c.current_work.updated_at).toLocaleString('ru-RU'):'');
 sync((stale?'● Последний проверенный снимок':'● GitHub')+' · '+(checked?new Date(checked):lastSuccess).toLocaleTimeString('ru-RU')+' · 60 с'+(stale?' · источник недоступен':''),stale?'yellow':'green');
 }catch(e){sync('● Нет подтверждённой связи · '+(lastSuccess?'последняя проверка '+lastSuccess.toLocaleTimeString('ru-RU'):'данные не получены')+' · '+e.message,'yellow');if(!view)$('tree').textContent='Не удалось загрузить карту. Повтор через минуту.'}finally{busy=false}}
 $('dependency-button').onclick=()=>openDependencyTree();$('dependency-close').onclick=()=>{$('dependency-tree').hidden=true};if(location.hash==='#dependency-tree')$('dependency-tree').hidden=false;
 $('search').oninput=renderTree;$('filter').onchange=renderTree;$('matrix').onclick=()=>{$('search').value='';$('filter').value='all';select('11');document.querySelector('[data-number="11"]')?.scrollIntoView({block:'center'})};$('conditions').onclick=()=>{const tree=$('tax-conditions');if(tree){tree.open=true;tree.scrollIntoView({block:'start'})}};$('expand').onclick=()=>{if(view)for(const [id,n] of view.ids)if(n.children)opened.add(id);renderTree()};$('collapse').onclick=()=>{opened.clear();renderTree()};$('refresh').onclick=refresh;
 refresh();setInterval(refresh,INTERVAL);document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh()});
})(globalThis);
