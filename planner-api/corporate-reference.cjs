'use strict';
// Public source facts only. No tax calculation, entitlement or liability promotion.
const hosts=new Set('free.bcpublications.ca laws.gnb.ca nslegislature.ca open.alberta.ca publications.saskatchewan.ca www.alberta.ca www.assembly.nl.ca www.canada.ca www.ntlegislativeassembly.ca www.ontario.ca www.princeedwardisland.ca www.revenuquebec.ca www.wsib.ca'.split(' '));
const fields=new Set('actual_tax_CAD bill business_limit_CAD cap_denominator cap_numerator complete condition consolidation_date constitutional_source content_length content_sha256 document_status effective effective_from evidence_sha256 evidence_url exception excluded_scope federal_general federal_section federal_sections federal_small field form formula_basis general general_effective general_previous government_scope kind law_as_of license license_url limit_effective limit_previous official_page ontario_general ontario_small ontario_small_effective ontario_small_previous pool_order production_eligible rate rate_basis references refund_timing region rule_id rules schedule scope section sections small small_effective small_effective_on_year_start small_previous source source_sha256 status statute year'.split(' '));
const kinds=new Set('corporate-rates corporate-regional-rates corporate-business-limit corporate-small-schedule ownership-legal-reference intercompany-part-iv-reference intercompany-refund-reference ordinary-trust-top-rate trust-distribution-guide-reference sift-regional-component section149-corporation section149-person settlement-trust-base-incorporation settlement-trust-contribution-scope settlement-trust-exemption qet-provincial-statutory-reference qet-provincial-tax qc-settlement-fncfs-only qc-crown-section985 ab-qet-corporate-rate qc-master-exemption qc-athlete-exemption qc-sift-corporate-rate qc-rca-filing-scope-evidence registered-charity-exemption public-body-exemption segregated-fund-classification qc-npo qc-charity ab-section35-corporation employee-trust-business employee-ownership-trust communal-trust employee-life-health-trust employee-benefit-plan-trust master-trust-exemption npo-exemption rca-refundable-tax qet-federal-tax athlete-trust-exemption qc-direct-government-crown-immunity-reference nt-settlement-bill-amendment-evidence trust-efile-taxable-income-field-evidence'.split(' '));
const regions='AB BC MB NB NL NS NT NU ON PE QC SK YT'.split(' ');
const autoKinds=['corporate-rates','corporate-regional-rates','corporate-business-limit','corporate-small-schedule'];
const observationSource=r=>r.kind==='corporate-rates'?'CRA-CORP-RATES':r.kind==='corporate-business-limit'?'CRA-BUSINESS-LIMIT':r.kind==='corporate-small-schedule'?'NL-CORP-SCHEDULE':r.region==='AB'?'AB-CORP-RATES':r.region==='QC'?'QC-CORP-RATES':'CRA-CORP-REGIONAL';
const rate=x=>typeof x==='string'&&/^\d+(?:\.\d{1,8})?$/.test(x)&&Number(x)>=0&&Number(x)<1;
const date=x=>typeof x==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x));
const sha=x=>/^[a-f0-9]{64}$/.test(x||'');
function publicUrl(x){try{const u=new URL(x);return u.protocol==='https:'&&!u.username&&!u.password&&!u.hash&&(hosts.has(u.hostname)||x==='https://raw.githubusercontent.com/justicecanada/laws-lois-xml/main/eng/acts/C-44.xml');}catch{return false;}}
function validateCorporateReference(raw){
 const d=JSON.parse(raw);
 if(d.schema!==1||d.production_eligible!==false||d.complete!==false||d.actual_tax_CAD!==null||!Array.isArray(d.rows)||!d.sources)throw Error('corporate reference scope');
 const attempt=d.refreshAttempt;
 const sourceFields=new Set(['url','checked','status','sha256','cloud_commit','reference_only']),sources=Object.entries(d.sources),counts={},ids=new Set(),used=new Set();
 if(sources.length!==65)throw Error('corporate source coverage');
 for(const [k,s] of sources){
  if(!/^[A-Z0-9-]+$/.test(k)||Object.keys(s).some(f=>!sourceFields.has(f))||!publicUrl(s.url)||s.status!=='ok'||!Number.isFinite(Date.parse(s.checked))||!sha(s.sha256)||s.cloud_commit!==undefined&&(!/^[a-f0-9]{40}$/.test(s.cloud_commit)||s.reference_only!==true))throw Error('corporate source identity '+k);
 }
 if(attempt!==undefined){
  const allowed=['AB-CORP-RATES','CRA-BUSINESS-LIMIT','CRA-CORP-RATES','CRA-CORP-REGIONAL','NL-CORP-SCHEDULE','QC-CORP-RATES'];
  const a=attempt,at=Date.parse(a?.attemptedUtc),failures=a?.failures;
  if(!a||Object.keys(a).sort().join(',')!=='attemptedUtc,failures,reason,status'||a.status!=='retained-last-verified'||a.reason!=='corporate-http-403'||!Number.isFinite(at)||!Array.isArray(failures)||!failures.length||failures.length>allowed.length||allowed.some(k=>!d.sources[k]||at<Date.parse(d.sources[k].checked))||failures.some((f,i)=>!f||Object.keys(f).sort().join(',')!=='httpStatus,sourceKey,stage'||!allowed.includes(f.sourceKey)||f.httpStatus!==403||!['robots','document'].includes(f.stage)||i&&failures[i-1].sourceKey>=f.sourceKey))throw Error('corporate refresh attempt');
  const keys=failures.map(f=>f.sourceKey);if(keys.includes('CRA-CORP-RATES')!==keys.includes('CRA-CORP-REGIONAL')||keys.includes('CRA-CORP-RATES')&&failures.find(f=>f.sourceKey==='CRA-CORP-RATES').stage!==failures.find(f=>f.sourceKey==='CRA-CORP-REGIONAL').stage)throw Error('corporate refresh attempt shared source');
 }
 for(const r of d.rows){
  if(!kinds.has(r.kind)||Object.keys(r).some(k=>!fields.has(k))||r.production_eligible===true||r.complete===true||r.actual_tax_CAD!=null||(!Number.isInteger(r.year)||r.year<2026||(!autoKinds.includes(r.kind)&&r.year!==2026))||![...regions,'FED'].includes(r.region))throw Error('corporate row scope');
  if(autoKinds.includes(r.kind)){const s=d.sources[observationSource(r)];if(!s||s.url!==r.source||r.year!==new Date(s.checked).getUTCFullYear()||r.scope!=='published-active-business-rate-reference-not-eligibility')throw Error('corporate observation identity');}
  const match=sources.filter(([,s])=>s.url===r.source);
  if(!match.length||r.source_sha256!==undefined&&!match.some(([,s])=>s.sha256===r.source_sha256))throw Error('corporate row source');
  match.forEach(([k])=>used.add(k));
  for(const k of ['rate','federal_general','federal_small','general','small','small_previous','general_previous','ontario_general','ontario_small','ontario_small_previous'])if(r[k]!=null&&!rate(r[k]))throw Error('corporate invalid rate');
  for(const k of ['business_limit_CAD','limit_previous'])if(r[k]!=null&&(!Number.isSafeInteger(r[k])||r[k]<0))throw Error('corporate invalid limit');
  for(const k of ['small_effective','general_effective','limit_effective','ontario_small_effective','effective_from','effective','consolidation_date'])if(r[k]!=null&&!date(r[k]))throw Error('corporate invalid effective date');
  for(const k of ['content_sha256','evidence_sha256'])if(r[k]!==undefined&&!sha(r[k]))throw Error('corporate invalid evidence hash');
  const id=JSON.stringify([r.kind,r.year,r.region,r.source,r.rule_id,r.effective,r.field]);
  if(ids.has(id))throw Error('corporate duplicate row');ids.add(id);
  counts[r.kind]=(counts[r.kind]||0)+1;
 }
 if(d.rows.length!==114||Object.keys(counts).length!==kinds.size||used.size!==sources.length||counts['ownership-legal-reference']!==22)throw Error('corporate reference coverage');
 const regional=d.rows.filter(r=>r.kind==='corporate-regional-rates'),fed=d.rows.filter(r=>r.kind==='corporate-rates'),limit=d.rows.filter(r=>r.kind==='corporate-business-limit'),schedule=d.rows.filter(r=>r.kind==='corporate-small-schedule');
 if(regional.length!==13||regions.some(x=>regional.filter(r=>r.region===x).length!==1)||fed.length!==1||limit.length!==1||schedule.length!==1)throw Error('corporate jurisdiction coverage');
 for(const r of regional)if(!rate(r.small)||!rate(r.general)||Number(r.small)>Number(r.general)||!Number.isSafeInteger(r.business_limit_CAD)||r.business_limit_CAD<=0||r.scope!=='published-active-business-rate-reference-not-eligibility')throw Error('corporate regional rate scope');
 if(!rate(fed[0].federal_general)||!rate(fed[0].federal_small)||Number(fed[0].federal_small)>Number(fed[0].federal_general)||fed[0].business_limit_CAD!==limit[0].business_limit_CAD)throw Error('corporate federal consistency');
 const observed=[...regional,...fed,...limit,...schedule];if(new Set(observed.map(r=>r.year)).size!==1)throw Error('corporate observation year coverage');
 const qc=regional.find(r=>r.region==='QC'),on=regional.find(r=>r.region==='ON'),nl=regional.find(r=>r.region==='NL'),sch=schedule[0].schedule;
 if(qc.small_effective_on_year_start!==true||!date(qc.small_effective)||!rate(qc.small_previous)||on.small!==fed[0].ontario_small||on.general!==fed[0].ontario_general||on.small_previous!==fed[0].ontario_small_previous||on.small_effective!==fed[0].ontario_small_effective||!Array.isArray(sch)||sch.length<4||sch.some((r,i)=>Object.keys(r).sort().join(',')!=='effective,rate'||!date(r.effective)||!rate(r.rate)||i&&r.effective<=sch[i-1].effective)||!sch.some(r=>r.effective===nl.small_effective&&r.rate===nl.small))throw Error('corporate transition consistency');
 const refund=d.rows.find(r=>r.kind==='intercompany-refund-reference');
 if(refund?.cap_numerator!==23||refund?.cap_denominator!==60||refund?.refund_timing!=='claim-not-cash'||JSON.stringify(refund?.pool_order)!=='["NERDTOH","ERDTOH"]'||refund.production_eligible!==false)throw Error('refund reference scope');
 return {rows:d.rows.length,sourceCount:sources.length,kinds:counts,regionalRates:13,ownershipRules:22,production_eligible:false,automaticRefresh:false,automaticRefreshKinds:autoKinds,observationYear:observed[0].year,...(attempt?{refreshAttempt:attempt}:{})};
}
module.exports={validateCorporateReference};
