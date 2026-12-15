'use strict';
// Snapshot membership comes from the existing catalogue producer; not eligibility.
const CATEGORIES=['Брокеры','Биржи','Банки'];
const DIRECTIONS=['long','short','options','bank','nontrade','unknown','restricted','reference'];
function validatePublicCatalogue(d){
 if(d?.schema!=='canada-planner-public-candidates/v1'||d.production_eligible!==false||!Array.isArray(d.forms))throw Error('invalid public catalogue');
 const formIds=new Set(), productIds=new Set();let rows=0,orgs=0,directions=0,withRows=0;
 const allowedForm=new Set(['id','sourceId','registrationRegion','referenceOnly','products']);
 const allowedProduct=new Set(['id','providerId','providerName','category','navigationType','profileId','productLabel','currency','occurrences','directionOccurrences','sourceUrls']);
 for(const f of d.forms){
  if(Object.keys(f).some(k=>!allowedForm.has(k))||typeof f.id!=='string'||formIds.has(f.id)||!Array.isArray(f.products))throw Error('invalid form');
  formIds.add(f.id);if(f.products.length)withRows++;
  const venues=new Set();
  for(const r of f.products){
   if(Object.keys(r).some(k=>!allowedProduct.has(k))||typeof r.id!=='string'||productIds.has(r.id)||!CATEGORIES.includes(r.category)||typeof r.navigationType!=='string'||!r.navigationType||typeof r.providerId!=='string'||typeof r.providerName!=='string'||!Number.isInteger(r.occurrences)||r.occurrences<1||!Array.isArray(r.sourceUrls))throw Error('invalid candidate');
   productIds.add(r.id);rows+=r.occurrences;venues.add(JSON.stringify([r.navigationType,r.category,r.providerId]));
   let n=0;for(const [key,count] of Object.entries(r.directionOccurrences||{})){
    if(!DIRECTIONS.includes(key)||!Number.isInteger(count)||count<1||count>r.occurrences)throw Error('invalid direction membership');n+=count;
   }
   if(n<r.occurrences)throw Error('candidate not represented by directions');
   directions+=n;
   for(const u of r.sourceUrls){const a=new URL(u);if(a.protocol!=='https:'||a.username||a.password||a.search||a.hash)throw Error('unsafe public URL');}
  }
  orgs+=venues.size;
 }
 const c={forms:formIds.size,formsWithProducts:withRows,uniqueProducts:productIds.size,accountOccurrences:rows,organizationBranches:orgs,directionOccurrences:directions};
 if(JSON.stringify(c)!==JSON.stringify(d.coverage))throw Error('coverage mismatch');
 return c;
}
function projectPublicForm(form,mode='account'){
 if(!['account','direction'].includes(mode))throw Error('invalid grouping mode');
 const build=(rows,side)=>{
  const types=new Map();
  for(const r of rows){
   const count=side?r.directionOccurrences[side]:r.occurrences;if(!count)continue;
   if(!types.has(r.navigationType))types.set(r.navigationType,new Map());
   const c=types.get(r.navigationType);if(!c.has(r.category))c.set(r.category,new Map());
   const p=c.get(r.category);if(!p.has(r.providerId))p.set(r.providerId,{providerId:r.providerId,providerName:r.providerName,products:[]});
   p.get(r.providerId).products.push({productId:r.id,profileId:r.profileId,label:r.productLabel,currency:r.currency,occurrences:count,sourceUrls:r.sourceUrls,eligibility:'unconfirmed'});
  }
  return [...types].map(([type,c])=>({type,categories:CATEGORIES.filter(k=>c.has(k)).map(category=>({category,organizations:[...c.get(category).values()]}))}));
 };
 if(mode==='account')return {legalFormId:form.id,mode,groups:build(form.products)};
 return {legalFormId:form.id,mode,branches:DIRECTIONS.flatMap(direction=>{const groups=build(form.products,direction);return groups.length?[{direction,groups}]:[];})};
}
module.exports={validatePublicCatalogue,projectPublicForm};
