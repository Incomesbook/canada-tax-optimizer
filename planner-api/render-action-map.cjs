'use strict';
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),outPath=path.join(root,'Карта действий.md');
const load=(file)=>JSON.parse(fs.readFileSync(path.join(root,file),'utf8'));
const LABEL={verified:'🟢 Сделано',partial:'🟡 В процессе',open:'🔴 Не сделано / не доказано',deferred:'⚪ Вне текущего разрешения'};
function validateHierarchy(actions){
 const seen=new Set();
 function visit(node,prefix){
  assert(typeof node.number==='string'&&/^\d+(?:\.\d+)*$/.test(node.number)&&!seen.has(node.number),'invalid/duplicate number '+node.number);
  if(prefix)assert(node.number.startsWith(prefix+'.')&&node.number.split('.').length===prefix.split('.').length+1,'invalid parent '+node.number);
  seen.add(node.number);assert(typeof node.priority==='boolean','priority '+node.number);
  assert(typeof (node.title||node.title_ru)==='string'&&(node.title||node.title_ru).length,'title '+node.number);
  if(Array.isArray(node.children)){assert(node.children.length>0,'empty group');assert(node.status===undefined||!prefix,'group status must be computed');node.children.forEach(x=>visit(x,node.number));}
  else{assert(Object.hasOwn(LABEL,node.status),'leaf status '+node.number);assert(typeof node.evidence_or_acceptance==='string'&&node.evidence_or_acceptance.trim(),'evidence/acceptance '+node.number);}
 }
 actions.forEach(a=>visit(a,''));return seen.size;
}
function stats(node){
 const s={verified:0,partial:0,open:0,deferred:0};
 function walk(x){if(Array.isArray(x.children))x.children.forEach(walk);else{assert(Object.hasOwn(s,x.status),'bad status');s[x.status]++;}}
 walk(node);const total=s.verified+s.partial+s.open;
 const state=total===0?'deferred':s.verified===total?'verified':s.verified*2>total?'partial':'open';
 return {...s,total,state,pct:total?(100*s.verified/total).toFixed(1):'—'};
}
function acceptedStatus(item){
 const status=item?.acceptance_status??(item?.status==='verified'?'verified':'open');
 assert(Object.hasOwn(LABEL,status),'invalid acceptance status');
 if(status==='verified'||status==='partial')assert(typeof item.evidence==='string'&&item.evidence.trim(),'missing individual evidence');
 return LABEL[status];
}
const esc=x=>String(x??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('|','&#124;').replace(/\r?\n/g,'<br>');
const prio=' <br>![ПРИОРИТЕТ](planner-api/priority-line.svg)';
function render(){
 const b=load('planner-api/tax-research-backlog.json'),c=b.project_coordination,p=c.action_map_presentation,t=c.requirement_trace;
 const actions=c.master_actions,reg=load(c.registries.sources).official_resource_inventory.catalogue_artifact_inventory;
 const manifest=load('catalogues/manifest.json'),forms=load('planner-api/generated/forms.json').forms,code=load('planner-api/generated/legal-codes.json');
 validateHierarchy(actions);assert(actions.length===16);
 const plan=require('./action-map-live.js').validate(b).plan;
 const all=stats({children:actions}),accepted=actions.filter(a=>a.status==='verified').length,L=[];
 const push=(...s)=>L.push(...s),table=(headers,rows)=>{push('| '+headers.join(' | ')+' |','| '+headers.map(()=>':---').join(' | ')+' |');for(const r of rows)push('| '+r.join(' | ')+' |');push('');};
 const title=n=>esc(n.title||n.title_ru)+(n.priority?prio:'');
 const parentStatus=n=>LABEL[stats(n).state];
 const count=n=>{const x=stats(n);return x.verified+'/'+x.total+' ('+x.pct+'%)';};
 push('# КАРТА ДЕЙСТВИЙ','', '# '+b.MAIN_OBJECTIVE,'','# '+p.automation_priority,'','> **СНАЧАЛА НАЛОГИ ВСЕХ 350 ФОРМ, ФЕДЕРАЛЬНЫЙ УРОВЕНЬ И 13 ПРОВИНЦИЙ/ТЕРРИТОРИЙ.** Автоматизация источников и устойчивость загрузки — параллельно. После налоговой приёмки — полный перечень платежей, ежегодные затраты, финансовая оптимизация. Торговые операции отдельно, без разрешения не выполнять.','',
 '## ОБЯЗАТЕЛЬНО: КАРТА ЗАМЕЧАНИЙ','',p.remarks.read_policy,'','[Карта замечаний — полный список нормализованных U001–U'+String(t.user_requirements_count).padStart(3,'0')+'](#карта-замечаний). Локальная полная книга: '+p.remarks.local_authoritative_book+'; приватные стенограммы не публикуются. При новом чате проверить актуальный commit и изменения книги. История: '+p.history_scope.evidence,'',
 '## Конечный результат','');

 const contract=c.agent_execution_contract;
 if(contract){push('## '+contract.title,'',contract.applies_to,'',...contract.rules.map(x=>'- '+x),'',contract.scope_explanation,'',contract.coverage,'');}
 for(const g of b['КОНЕЧНЫЙ РЕЗУЛЬТАТ — КРИТЕРИИ ЗАВЕРШЕНИЯ'])push('- **'+g.id+'** — '+g.criterion+' — '+acceptedStatus(g));
 push('','## Статистика — вычисляется из листьев','',
 '**'+all.verified+' / '+all.total+' ('+all.pct+'%)** проверенных применимых подзадач; 🟡 '+all.partial+' в процессе; 🔴 '+all.open+' открыто; ⚪ '+all.deferred+' вне текущего разрешения. **Общая приёмка этапов: '+accepted+'/'+actions.length+'.** Это доля закрытых листьев одинакового веса, не процент реализованного кода и не доказательство полного денежного результата.','',
 'Статус справа: 🟢 выполнено в указанном scope; 🟡 частично; 🔴 не выполнено или не доказано; ⚪ не разрешено. Родитель: 100% зелёных применимых листьев — 🟢; более 50%, но менее 100% — 🟡; 50% и менее — 🔴. Ровно половина — красный. ⚪ исключается из знаменателя. Цветная линия '+prio.trim()+' — приоритет, не доказательство готовности.','',
 '### Все основные пункты','');
 table(['№','Пункт','Принято','Gate','Статус'],actions.map(a=>[a.number,title(a),count(a),a.status==='verified'?'Принят':'Не принят',parentStatus(a)]));
 const leaves=actions.flatMap(a=>a.children.flatMap(g=>g.children));
 table(['Область','Принято','Значение'],[['application','Приложение: налоги, движок, UI и доставка'],['map_support','Сама карта, представление и порт'],['project_governance','История и доказательства']].map(([scope,label])=>{const s=stats({children:leaves.filter(l=>l.work_scope===scope)});return[label,s.verified+'/'+s.total+' ('+s.pct+'%)','Уникальные листья; не процент реализации'];}));
 push('**Раздел 15:** '+c.agent_execution_contract.scope_explanation,'','**Зависимости листьев:** '+c.execution_dependency_review.leaf_graph_scope,'');
 table(['Ближайший пункт','Зависит от','Приёмка'],c.execution_dependency_review.next_leaf_dependencies.map(x=>[x.number,x.dependsOn.join(', '),esc(x.acceptance)]));
 if(plan){
  const r=c.execution_dependency_review;
  push('## Инженерная приёмка карты (отдельно от реализации приложения)','',
   '**Проект карты, не окончательная приёмка.** '+plan.order.length+' конечных подпунктов, '+plan.graph.edge_count+' связей, '+(Math.max(...plan.levels.values())+1)+' топологических волн; '+t.requirement_details.length+' U и '+t.criterion_details.length+' C с прямыми плановыми привязками. Нулевая цикличность проверяется тестом; смысловая полнота и история остаются открыты.','',
   'Строго подтверждено с учётом предшественников и аудита: '+plan.effectiveVerified.length+'/'+(plan.order.length-1)+'. Ранее записанные узкие доказательства сохранены.','',
   plan.graph.stage_policy,'',...r.map_readiness.remaining.map(x=>'- '+esc(x)),'',
   ...(r.phase_acceptance_contract?['### Границы фаз','',r.phase_acceptance_contract.policy,'','До денежного расчёта A09: '+r.phase_acceptance_contract.pre_A09_required.join(', '),'','Поздняя интеграция: '+r.phase_acceptance_contract.late_integration.join(', '),'',r.phase_acceptance_contract.post_tax_cost_gate,'',r.phase_acceptance_contract.post_release,'']:[]),
   ...(r.history_reconciliation?['### Восстановление истории','',...r.history_reconciliation.new_evidence.map(x=>'- '+esc(x)),'',...r.history_reconciliation.remaining.map(x=>'- '+esc(x)),'']:[]),
   '<details>','<summary>13 обязательных полей исполнения и кандидаты инструментов</summary>','');
  table(['Поле','Каноническое определение'],Object.entries(r.leaf_contract.resolve).map(([k,v])=>[esc(k),esc(v)]));
  table(['Возможность','Кандидаты'],Object.entries(r.capability_candidates).map(([k,v])=>[esc(k),esc(Array.isArray(v)?v.join(', '):v)]));push('</details>','');
 }

 const nav=p.agent_navigation;
 if(nav){push('## Навигация нового агента: приложение, источники и документы','',nav.application.navigation,'', '[Decision Workspace]('+nav.application.live_url+') · [QA]('+nav.application.qa_url+') · [Локальная карта]('+nav.application.monitor_url+') · [GitHub Pages]('+nav.application.public_monitor+')','','**Порядок:**');for(const w of nav.order)push('- '+w.phase+' · '+w.title+' — '+w.actions.join(', ')+': '+w.why);push('','**Юридическая цепочка:**',...nav.rule_chain.map(x=>'- '+x),'','**Источники:**',...Object.entries(nav.source_map).map(([k,v])=>'- ['+k+']('+v+')'),'','**Документы и локальные расположения:**');for(const x of nav.documents)push('- '+x.title+' — '+x.root+'/'+x.path+' (раздел '+x.section+', SHA '+x.sha256+')');push('','**Корни локальных файлов:**',...Object.entries(nav.roots).map(([k,v])=>'- '+k+': '+v),'','**Код GitHub:**',...nav.github_code.map(x=>'- ['+x.path+']('+x.url+') — '+x.section),'','**Локальный код:**',...nav.local_code.map(x=>'- '+x.root+'/'+x.path+' — '+x.section+' · '+x.role),'',nav.history_coverage,'');}
 const cond=p.tax_condition_tree;if(cond){push('## '+cond.title,'',cond.form_rule,'','[Канонические зависимости]('+cond.source+') · [Правовые формы]('+cond.form_catalogue+')','');for(const x of cond.branches){push('### '+x.title+' · '+x.target,'',...x.conditions.map(v=>'- '+v),'','Домены: '+x.domains.map(n=>n.id+' ← '+(n.depends_on.join(', ')||'—')).join('; '),'');}}
 const grouping=p.legal_form_grouping;if(grouping){push('## '+grouping.title,'',p.numbering_contract.policy,'',grouping.source.live_observation,'');for(const x of grouping.surfaces)push('- '+x.label+' → '+x.target);push('');const walk=(x,depth=0)=>{push('  '.repeat(depth)+'- **'+esc(x.label)+'** → '+x.target+(x.detail?' — '+esc(x.detail):''));for(const child of x.children||[])walk(child,depth+1)};walk(grouping.tree);push('','### Иконки карточки правовой формы','');table(['Иконка','Значение','Пункт'],grouping.icons.map(x=>[esc(x.label),esc(x.meaning),x.target]));walk(grouping.ownership);push('',grouping.acceptance,'');}
 const route= require('./action-map-live.js').executionRoute(require('./action-map-live.js').validate(b)); if(route&&c.execution_dependency_review.execution_route){const cfg=c.execution_dependency_review.execution_route;push('## Порядок выполнения от первого пункта до последнего','',cfg.baseline,'',cfg.rule,'',cfg.gate,'',route.next?'**Следующий пункт: '+route.next.number+' · '+actions.flatMap(a=>a.children.flatMap(g=>g.children)).find(l=>l.number===route.next.number).title+'**':'Нет следующего доступного пункта.','');table(['Пункт','Состояние маршрута','Открытые предшественники','Аудит'],route.rows.map(x=>[x.number,({accepted:'Принято в scope',ready:'Начать проверку',blocked:'Ждёт предшественников',audit:'Сначала аудит'})[x.status],x.blocked.join(', ')||'—',x.audit.join(', ')||'—']));push('Отдельно, вне разрешения: '+route.deferred.join(', '),'');} push('## 1.2.2 · Полное дерево зависимостей','', '[Открыть интерактивный граф](http://127.0.0.1:8997/#dependency-tree) · [Канонический DAG](planner-api/tax-research-backlog.json). Стрелка от предшественника к зависимому пункту.',''); if(plan){table(['Пункт','Прямые предшественники','Прямые потомки','Волна'],plan.order.map(k=>[k,plan.graph.edges[k].join(', ')||'—',plan.order.filter(x=>plan.graph.edges[x].includes(k)).join(', ')||'—',String(plan.levels.get(k))]));} push('## Подробные пункты и подпункты','');
 for(const a of actions){
  push('### '+a.number+'. '+a.title_ru,'',a.priority?'![ПРИОРИТЕТ](planner-api/priority-line.svg)':'','',
  '**Зависимости:** '+(a.dependsOn.join(', ')||'нет')+'; **налоговые задачи:** '+a.tax_tasks.join(', ')+'.','',
  '**Приёмка этапа:** '+a.acceptance,'','**Следующее действие:** '+a.nextStep,'');
  const rows=[[a.number,'**'+title(a)+'**','Принято '+count(a)+'; gate '+(a.status==='verified'?'принят':'не принят'),parentStatus(a)]];
  for(const g of a.children){rows.push([g.number,'**'+title(g)+'**','Принято '+count(g),parentStatus(g)]);
   for(const l of g.children)rows.push([l.number,title(l),esc(l.evidence_or_acceptance),LABEL[l.status]]);
  }
  table(['№','Действие','Доказательство / что осталось проверить','Статус'],rows);
  if(plan){
   const nodes=a.children.flatMap(g=>g.children),r=c.execution_dependency_review;
   push('<details>','<summary>План исполнения конечных подпунктов · '+nodes.length+'</summary>','');
   for(const key of new Set(nodes.map(l=>plan.plans[l.number].profile))){const p1=plan.profiles[key];push('**Профиль '+key+' (кандидаты владельца):** '+p1.owner_candidates.map(f=>'['+f+']('+f+')').join(' · '),'','Инструменты: '+p1.toolIds.join(', ')+'. Оптимизация: '+esc(p1.optimization),'');}
   table(['ID','Предшественники','Замечания / критерии','План теста / ожидаемый результат'],nodes.map(l=>{const q=plan.byLeaf.get(l.number),test=plan.plans[l.number];return[l.number,plan.graph.edges[l.number].join(', ')||'—',q.U.concat(q.C).join(', '),esc(test.testId+' · '+test.test_and_expected)]}));
   if(plan.audit){const rows=[];for(const l of nodes)for(const x of plan.plans[l.number].audit_obligations||[])rows.push([l.number+' / '+x.id,x.status,esc(x.finding),esc(x.testId+' · '+x.acceptance_test),x.prerequisite_audit_ids.join(', ')||'—',x.related_leaf_ids.join(', '),x.gating_leaf_ids.join(', '),x.link_ids.map(i=>'[Источник '+i+']('+plan.audit.links[i-1]+')').join(' · ')]);if(rows.length)table(['Владелец / аудит','Статус','Замечание','Приёмка','Предшественники аудита','Связанные пункты','Блокирует приёмку','Источники'],rows);}
   push('Сквозные требования: '+t.leaf_trace_policy.cross_cutting_requirements.join(', ')+'. Параллельность — по DAG и разным ресурсам/writers. Источник нормы, фактические тесты, evidence и rollback подтверждаются перед и после исполнения.','',
    '</details>','');
  }

  const refs=p.catalogues_by_section?.[a.number]||[];
  if(refs.length){push('<details>','<summary>Каталоги раздела '+a.number+' · '+refs.length+'</summary>','');for(const x of refs)push('- '+(x.url?'['+esc(x.title||x.name)+']('+x.url+')':esc(x.title||x.name))+' — '+esc(x.name)+' · '+esc(x.status)+(x.target?' → '+x.target:''));push('','</details>','');}
 }
 push('## Существующие каталоги и реестры','',
 'Один канонический [реестр источников]('+c.registries.sources+'), [реестр инструментов]('+c.registries.tools+'), [граф зависимостей T00–T19]('+c.registries.dependencies+'), [manifest](catalogues/manifest.json). Это входы карты, не самостоятельные планы. '+reg.paths.length+' опубликованных JSON-артефактов в текущем реестре; '+Object.keys(manifest.sources).length+' manifest sources. Существование артефакта не означает полную правовую применимость. Upstream: [canada-open-registry-feed](https://github.com/Incomesbook/canada-open-registry-feed). Дополнительные локальные QA-артефакты не выдавать за опубликованные.','');
 for(const [role,paths] of Object.entries(reg.roles)){push('**'+esc(role)+' ('+paths.length+')**','');for(const f of paths){assert(fs.existsSync(path.join(root,f)),'missing catalogue '+f);push('- ['+f+']('+f+') — 🟢 существует; применимость по соответствующему пункту.');}push('');}
 push('**Manifest source IDs:** '+Object.keys(manifest.sources).sort().join(', ')+'.','',
 '**Правовые формы:** '+forms.length+' уникальных записей, '+forms.filter(x=>x.referenceOnly).length+' справочных; '+code.codes.length+' официальных ключей. [Канонические формы](planner-api/generated/forms.json), [коды](planner-api/generated/legal-codes.json), [crosswalk](planner-api/legal-crosswalk.json).','',
 '<details>','<summary>Все '+forms.length+' ID форм — индивидуальная налоговая приёмка</summary>','');
 table(['ID','Юрисдикция / тип','Статус налоговой приёмки'],forms.map(f=>[esc(f.id),esc(f.registrationRegion)+' / '+(f.referenceOnly?'справочная':'кандидат'),acceptedStatus(p.form_acceptance?.[f.id])]));
 push('</details>','','## Карта замечаний','',
 'Каждое замечание хранится по постоянному ID и связано с пунктами плана. Индивидуальная приёмка U/C пока не доказана; отдельные выполненные подзадачи показаны выше, не дублировать их в статистике.','');
 const group=(groups,key,id)=>groups.find(g=>g[key].includes(id));
 table(['ID','Замечание / требование','Этапы','Конечные подпункты (план)','Статус приёмки'],t.requirement_details.map(r=>[r.id,esc(r.requirement),group(t.user_groups,'requirements',r.id).actions.join(', '),r.planned_leaf_ids?.join(', ')||'—',acceptedStatus(r)]));
 push('## Исторические критерии','',
 '<details>','<summary>Все '+t.criterion_details.length+' критериев C001–C260, ссылки на действия и домены</summary>','');
 table(['ID','Критерий','Этапы / домены','Конечные подпункты (план)','Статус приёмки'],t.criterion_details.map(r=>{const g=group(t.criteria_groups,'criteria',r.id);return[r.id,esc((r.title?r.title+' — ':'')+r.criterion),g.actions.join(', ')+' / '+g.domains.join(', '),r.planned_leaf_ids?.join(', ')||'—',acceptedStatus(r)];}));
 push('</details>','','## Порядок обновления карты','',p.update_protocol,'',
 'Источник истины: [tax-research-backlog.json](planner-api/tax-research-backlog.json). Генератор: [render-action-map.cjs](planner-api/render-action-map.cjs). Никаких бесконечных копий актуальных данных. Git history и необходимая юридическая история — отдельные ограничения хранения.','');
 return require('./action-map-live.js').displayNumber(L.join('\n')).trimEnd()+'\n';
}
if(require.main===module){const md=render();if(process.argv.includes('--check'))assert.equal(fs.readFileSync(outPath,'utf8'),md,'generated action map is stale');else fs.writeFileSync(outPath,md,'utf8');console.log('action map',process.argv.includes('--check')?'checked':'generated');}
module.exports={render,stats,validateHierarchy,acceptedStatus};
