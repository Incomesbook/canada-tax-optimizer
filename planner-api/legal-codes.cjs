'use strict';
const kinds=['NUANS','ELF','REQ-QC','T3'];

// Identity classification, not an additional tax calculator. A T3 code
// denotes a reporting category that needs actual facts and applicable law.
const codeRoles=Object.freeze({NUANS:'registration-report-identity',ELF:'entity-legal-form-identity','REQ-QC':'registration-form-identity',T3:'trust-tax-reporting-condition'});
function classifyLegalCode(code,formId,referenceOnly){
 const roles=[...new Set(code.records.map(r=>codeRoles[r.kind]))];
 if(roles.length!==1||!roles[0])throw Error('unreviewed legal code source role '+code.key);
 const role=roles[0],taxRelevant=role==='trust-tax-reporting-condition';
 return {role,formId:formId??null,referenceOnly:formId==null?null:referenceOnly,taxRelevant,applicability:taxRelevant?'unresolved':'identity-context',independentTaxSubject:false,actualTaxCAD:null};
}
function projectLegalCodes(crosswalk,catalogue,sources){
 if(crosswalk?.schema!=='canada-planner-legal-crosswalk/v1'||crosswalk.production_eligible!==false||!Array.isArray(crosswalk.forms)||crosswalk.forms.length!==catalogue.forms.length)throw Error('invalid legal crosswalk');
 const inventory=new Map();
 for(const kind of kinds){
  const d=sources[kind];if(d?.kind!==kind||!Array.isArray(d.rows))throw Error('missing legal source '+kind);
  for(const row of d.rows){
   if(typeof row.namespace!=='string'||typeof row.code!=='string'||!row.code||typeof row.title!=='string'||!/^https:\/\//.test(row.source))throw Error('invalid official code record');
   const key=row.namespace+'|'+row.code;
   if(!inventory.has(key))inventory.set(key,{key,namespace:row.namespace,code:row.code,records:[]});
   inventory.get(key).records.push({kind,...row});
  }
 }
 const assigned=new Set(),owners=new Map(),ids=new Set(),forms=[];
 for(const [i,f] of crosswalk.forms.entries()){
  if(f.id!==catalogue.forms[i].id||ids.has(f.id)||!Array.isArray(f.keys)||new Set(f.keys).size!==f.keys.length)throw Error('form crosswalk identity');
  ids.add(f.id);
  const codes=f.keys.map(key=>{if(!inventory.has(key)||assigned.has(key))throw Error('unknown or duplicate mapped code '+key);assigned.add(key);owners.set(key,{id:f.id,referenceOnly:catalogue.forms[i].referenceOnly});return key;});
  forms.push({id:f.id,officialCodeKeys:codes,codeStatus:codes.length?'mapped-reference':'no-confirmed-crosswalk',taxIdentity:{selectionRole:catalogue.forms[i].referenceOnly?'reference-only':'scenario-candidate',codeEvidence:codes.length?'linked':'unlinked',applicability:'unresolved',actualTaxCAD:null}});
 }
 const codes=[...inventory.values()].map(x=>({...x,mappingStatus:assigned.has(x.key)?'mapped-reference':'unassigned-reference',condition:classifyLegalCode(x,owners.get(x.key)?.id,owners.get(x.key)?.referenceOnly)}));
 const linked=forms.filter(f=>f.officialCodeKeys.length).length;
 return {schema:'canada-planner-legal-code-index/v1',production_eligible:false,scope:'official identifier reference only; not entity or tax eligibility',coverage:{forms:forms.length,linkedForms:linked,unlinkedForms:forms.length-linked,uniqueCodes:inventory.size,records:codes.reduce((n,x)=>n+x.records.length,0),mappedCodes:assigned.size,unassignedCodes:inventory.size-assigned.size},conditionCoverage:{schema:'legal-code-condition-roles/v1',classifiedCodes:codes.length,trustReportingConditions:codes.filter(x=>x.condition.taxRelevant).length,identityContextCodes:codes.filter(x=>!x.condition.taxRelevant).length,unassignedCodes:inventory.size-assigned.size,actualLiabilityComplete:false},forms,codes};
}
module.exports={projectLegalCodes,kinds};
