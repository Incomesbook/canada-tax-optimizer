'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{execFileSync}=require('node:child_process');
const {validatePublicCatalogue,projectPublicForm}=require('./public-catalogue.cjs');
const {projectProgressive}=require('./progressive-reference.cjs');
const {mergeReviewedQC}=require('./qc-reference.cjs');
const {validatePersonalReference}=require('./personal-reference.cjs');
const {validateCorporateReference}=require('./corporate-reference.cjs');
const {projectLegalCodes,kinds}=require('./legal-codes.cjs');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const parse=b=>JSON.parse(b.toString('utf8'));
const describe=(p,b)=>({path:p,bytes:b.length,sha256:sha(b)});
function verifyBytes(b,ref){if(!ref||b.length!==ref.bytes||sha(b)!==ref.sha256)throw Error('artifact integrity mismatch: '+ref?.path);return b;}
function read(root,relative){if(!/^(catalogues|planner-api)\/[A-Za-z0-9_./-]+\.json$/.test(relative)||relative.split('/').includes('..'))throw Error('invalid source path');return fs.readFileSync(path.join(root,relative));}
function validateSharedFilter(contract,manifest){
 const f=contract.shared_filter,ids=['activity','region','form','registration','naics','role','income','pe','noc'];
 if(f?.schema!=='canada-planner-shared-filter/v1'||f.id!=='legal-scenario-scope'||JSON.stringify(f.consumers)!==JSON.stringify(['comparison','ownership'])||f.selection_state!=='single-local-state'||f.private_selection_upload!==false||f.production_eligible!==false||JSON.stringify(contract.consumers)!==JSON.stringify(['financial_catalogue','shared_legal_form_filter'])||JSON.stringify(f.dimensions?.map(d=>d.id))!==JSON.stringify(ids))throw Error('shared filter contract identity');
 for(const d of f.dimensions){if(d.mode!==(['naics','noc'].includes(d.id)?'classification-context':'scenario')||!Array.isArray(d.sources)||!d.sources.length||new Set(d.sources).size!==d.sources.length||d.sources.some(k=>!Object.hasOwn(manifest.sources,k)))throw Error('shared filter source '+d.id);}
 if(f.forms?.path!=='planner-api/generated/forms.json'||f.forms.identity!=='id'||f.forms.selectable!=='referenceOnly=false'||f.forms.references!=='referenceOnly=true; display-only; no inferred eligibility'||f.legal_codes!=='planner-api/generated/legal-codes.json'||f.classification_manifest!=='catalogues/manifest.json'||f.tax_index!=='planner-api/generated/index.json')throw Error('shared filter artifact identity');
 if(!f.dimensions.find(d=>d.id==='form').sources.includes('T3')||f.legal_code_conditions?.path!==f.legal_codes||f.legal_code_conditions?.schema!=='legal-code-condition-roles/v1'||f.legal_code_conditions?.code_selector!=='codes[].condition'||f.legal_code_conditions?.form_selector!=='forms[].taxIdentity'||f.legal_code_conditions?.complete!==false||f.legal_code_conditions?.production_eligible!==false)throw Error('shared filter legal code conditions');
 return f;
}
function describeStatutoryComponent(root,contract){
 const c=contract.calculation?.statutory_component,r=contract.calculation?.residence_component;
 const valid=p=>typeof p==='string'&&/^planner-api\/[a-z0-9-]+\.cjs$/.test(p);
 if(c?.path!=='planner-api/statutory-calculation.cjs'||c.entrypoint!=='quoteStatutoryBrackets'||c.production_eligible!==false||r?.production_eligible!==false||!c.additional_entrypoints||typeof c.additional_entrypoints!=='object'||Array.isArray(c.additional_entrypoints))throw Error('statutory contract identity');
 const additional=Object.keys(c.additional_entrypoints);
 if(additional.includes(c.entrypoint)||additional.some(k=>typeof c.additional_entrypoints[k]!=='string'||!c.additional_entrypoints[k].trim()))throw Error('statutory contract entrypoints');
 const declared=[r.path,r.sojourner_component,r.special_deeming_component,r.timeline_component,...(c.trust_status_component===undefined?[]:[c.trust_status_component])];
 if(declared.some(p=>!valid(p)||p===c.path)||new Set(declared).size!==declared.length)throw Error('statutory contract dependencies');
 const file=path.resolve(root,c.path),api=require(file),names=[c.entrypoint,...additional];
 if(Object.keys(api).length!==names.length||names.some(n=>!Object.hasOwn(api,n)||typeof api[n]!=='function'))throw Error('statutory export mismatch');
 const visited=new Set([file]),deps=[];
 function walk(mod){
  if(!mod)throw Error('statutory dependency missing');
  for(const child of mod.children){
   if(visited.has(child.filename))continue;
   visited.add(child.filename);
   const p=path.relative(root,child.filename).split(path.sep).join('/');
   if(!valid(p))throw Error('statutory dependency outside contract: '+p);
   deps.push(p);walk(child);
  }
 }
 walk(require.cache[file]);
 if(JSON.stringify(deps.sort())!==JSON.stringify(declared.slice().sort()))throw Error('statutory dependency mismatch');
 return {...describe(c.path,fs.readFileSync(file)),entrypoint:c.entrypoint,additionalEntrypoints:additional,dependencies:deps.map(p=>describe(p,fs.readFileSync(path.join(root,p)))),inputUnit:c.amount_unit,scope:'Conditional statutory components only; see contract for each entrypoint, year, facts, and limitations; actual liability unknown',production_eligible:false};
}
function validateRefreshAttempt(m){
 if(!Object.hasOwn(m,'refreshAttempt'))return null;
 const a=m.refreshAttempt,keys=['attemptedUtc','failedSources','reason','retainedCheckedUtc','retainedCommit','status'];
 const failures=a?.failedSources,allowed=['EMPLOYMENT','NOC','NUANS'];
 const validFailures=Array.isArray(failures)&&failures.length>0&&failures.length<=allowed.length&&failures.every((k,i)=>allowed.includes(k)&&Object.hasOwn(m.sources||{},k)&&(!i||failures[i-1]<k));
 const reasonOK=['classification-transient-timeout','classification-transient-delivery-failure'].includes(a?.reason)||a?.reason==='EMPLOYMENT-transient-timeout'&&JSON.stringify(failures)==='["EMPLOYMENT"]';
 if(!a||Object.keys(a).sort().join(',')!==keys.join(',')||a.status!=='retained-last-verified'||!reasonOK||!validFailures||a.retainedCheckedUtc!==m.checkedUtc||!/^[a-f0-9]{40}$/.test(a.retainedCommit||'')||!m.sources?.['CRA-PROGRESSIVE'])throw Error('classification retention identity');
 const date=x=>typeof x==='string'&&/T.*(?:Z|[+-]\d\d:\d\d)$/.test(x)?Date.parse(x):NaN,old=date(a.retainedCheckedUtc),attempt=date(a.attemptedUtc);
 if(!Number.isFinite(old)||!Number.isFinite(attempt)||attempt<=old||attempt-old>48*3600000)throw Error('classification retention timing');
 return a;
}
function build(root,tax){
 const manifestRaw=read(root,'catalogues/manifest.json'),m=parse(manifestRaw);
 if(m.schema!==1||!m.sources||Object.keys(m.errors||{}).length)throw Error('classification manifest incomplete');
 const retainedAttempt=validateRefreshAttempt(m);
 const artifacts=[];
 for(const [kind,entry] of Object.entries(m.sources)){
  const refs=['data','structure','elements'].filter(k=>entry[k]).map(k=>entry[k]);
  if(!refs.length)throw Error('missing classification artifact '+kind);
  for(const r of refs){const b=verifyBytes(read(root,r.path),r);parse(b);artifacts.push({kind,...describe(r.path,b)});}
 }
 const result=parse(tax.result),client=parse(tax.client);
 if(!/^[a-f0-9]{40}$/.test(tax.commit)||result.schema!==1||client.schema!==1||result.client?.path!=='tax_client.json'||!Number.isFinite(Date.parse(result.checked)))throw Error('invalid tax source identity');
 verifyBytes(tax.client,result.client);
 if(client.checked!==result.checked)throw Error('tax source timestamp mismatch');
 const raw=read(root,'planner-api/public-catalogue.json'),catalogue=parse(raw),coverage=validatePublicCatalogue(catalogue);
 const crosswalkRaw=read(root,'planner-api/legal-crosswalk.json');
 const legalCodes=projectLegalCodes(parse(crosswalkRaw),catalogue,Object.fromEntries(kinds.map(k=>[k,parse(read(root,m.sources[k].data.path))]))),legalCodesBytes=Buffer.from(JSON.stringify(legalCodes)+'\n');
 const codeById=new Map(legalCodes.forms.map(f=>[f.id,f]));
 const forms={schema:'canada-planner-form-projections/v1',production_eligible:false,forms:catalogue.forms.map(f=>({id:f.id,sourceId:f.sourceId,registrationRegion:f.registrationRegion,referenceOnly:f.referenceOnly,officialCodeKeys:codeById.get(f.id).officialCodeKeys,codeStatus:codeById.get(f.id).codeStatus,account:projectPublicForm(f,'account').groups,direction:projectPublicForm(f,'direction').branches}))};
 const formBytes=Buffer.from(JSON.stringify(forms)+'\n');
 const contract=read(root,'planner-api/contract.json'),contractData=parse(contract);validateSharedFilter(contractData,m);
 const qcRaw=read(root,'planner-api/qc-reviewed-brackets.json');
 const progressive=mergeReviewedQC(projectProgressive(read(root,'catalogues/cra-progressive.json'),m),qcRaw,client,tax.details),progressiveBytes=Buffer.from(JSON.stringify(progressive)+'\n');
 const personalRaw=read(root,'planner-api/personal-reviewed-reference.json'),personalCoverage=validatePersonalReference(personalRaw,progressive);
 const corporateRaw=read(root,'planner-api/corporate-reviewed-reference.json'),corporateCoverage=validateCorporateReference(corporateRaw);
 const statutory=describeStatutoryComponent(root,contractData);
 const rc=parse(read(root,m.sources.RC4018.data.path)),geo=parse(read(root,m.sources['CRA-GEOGRAPHY'].data.path));
 const graph=require('./statutory-calculation.cjs').buildResidenceConditionGraph(rc.rows.filter(r=>r.namespace==='CRA:RC4018').map(r=>r.code),rc.rows.filter(r=>r.namespace==='CRA:T1:17700').map(r=>r.code),geo.rows.filter(r=>r.namespace==='CRA:RC4018:Appendix-A'&&r.code!=='EX').map(r=>r.code));
 graph.sourceArtifacts=[...artifacts.filter(x=>['RC4018','CRA-GEOGRAPHY'].includes(x.kind))];
 const index={schema:'canada-planner-api-index/v1',production_eligible:false,decision_ready:false,classification:{manifest:describe('catalogues/manifest.json',manifestRaw),checked:m.checkedUtc,...(retainedAttempt?{refreshAttempt:retainedAttempt}:{}),sourceCount:Object.keys(m.sources).length,artifacts,formCodeMapping:{source:describe('planner-api/legal-crosswalk.json',crosswalkRaw),index:describe('planner-api/generated/legal-codes.json',legalCodesBytes),coverage:legalCodes.coverage,conditionCoverage:legalCodes.conditionCoverage,production_eligible:false}},financial:{source:describe('planner-api/public-catalogue.json',raw),projections:describe('planner-api/generated/forms.json',formBytes),coverage,selectableForms:catalogue.forms.filter(f=>!f.referenceOnly).length,refreshStatus:'staged-snapshot-not-live-provider-refresh',eligibility:'unconfirmed'},tax:{repository:'Incomesbook/canada-open-registry-feed',commit:tax.commit,checked:result.checked,sourceCount:result.source_count,result:{...describe('tax_result.json',tax.result),url:'https://raw.githubusercontent.com/Incomesbook/canada-open-registry-feed/'+tax.commit+'/tax_result.json'},client:{...describe('tax_client.json',tax.client),url:'https://raw.githubusercontent.com/Incomesbook/canada-open-registry-feed/'+tax.commit+'/tax_client.json'},upstreamProductionEligible:result.production_eligible===true,upstreamDecisionReady:result.decision_ready===true,review:result.change_summary||null,progressiveReference:{...describe('planner-api/generated/progressive-reference.json',progressiveBytes),coverage:progressive.coverage,missingRegions:progressive.missingRegions,reviewedQc:describe('planner-api/qc-reviewed-brackets.json',qcRaw),bracketCrosscheck:progressive.bracketCrosscheck,production_eligible:false},personalReference:{...describe('planner-api/personal-reviewed-reference.json',personalRaw),coverage:personalCoverage,sourceStatus:'mixed: automatic registered-plan limits, payroll contributions and reviewed 2026/2027 personal credit editions; other reviewed facts retain original timestamps'},corporateReference:{...describe('planner-api/corporate-reviewed-reference.json',corporateRaw),coverage:corporateCoverage,sourceStatus:corporateCoverage.refreshAttempt?'retained-last-verified: corporate HTTP 403; no current corporate refresh':'mixed: automatic dated corporate rate observations; special reviewed facts retain original timestamps'},calculationEngine:'partial-statutory-component',statutoryCalculation:statutory,residenceConditions:graph},contract:describe('planner-api/contract.json',contract),consumers:contractData.consumers};
 return {index,formBytes,progressiveBytes,legalCodesBytes};
}
function publish(root,built){
 const dir=path.join(root,'planner-api','generated');fs.mkdirSync(dir,{recursive:true});
 for(const [name,b] of [['forms.json',built.formBytes],['progressive-reference.json',built.progressiveBytes],['legal-codes.json',built.legalCodesBytes],['index.json',Buffer.from(JSON.stringify(built.index,null,2)+'\n')]]){
  const dst=path.join(dir,name),tmp=dst+'.tmp';fs.writeFileSync(tmp,b,{flag:'wx'});fs.renameSync(tmp,dst);
 }
}
function fetchTax(commit){
 const gh=args=>execFileSync('gh',args,{maxBuffer:8*1024*1024,timeout:30000});
 const repo='repos/Incomesbook/canada-open-registry-feed';
 if(!commit)commit=JSON.parse(gh(['api','--method','GET',repo+'/git/ref/heads/main'])).object.sha;
 if(!/^[a-f0-9]{40}$/.test(commit))throw Error('invalid tax commit');
 const raw=p=>gh(['api','--method','GET','-H','Accept: application/vnd.github.raw+json',repo+'/contents/'+p+'?ref='+commit]);
 return {commit,result:raw('tax_result.json'),client:raw('tax_client.json'),details:{qc_finance_thresholds:raw('tax_details/qc_finance_thresholds/0.json'),bracket_crosscheck:raw('tax_details/bracket_crosscheck/0.json')}};
}
if(require.main===module){const root=path.resolve(__dirname,'..'),tax=fetchTax(process.env.PLANNER_TAX_REF),built=build(root,tax);publish(root,built);console.log(JSON.stringify({sources:built.index.classification.sourceCount,artifacts:built.index.classification.artifacts.length,financial:built.index.financial.coverage,taxCommit:tax.commit,production_eligible:false}));}
module.exports={build,fetchTax,verifyBytes,publish,validateSharedFilter,validateRefreshAttempt,describeStatutoryComponent};
