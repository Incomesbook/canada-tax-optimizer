'use strict';
// Validate a reviewed public source snapshot, not a second computation engine.
const hosts=new Set('cdn-contenu.quebec.ca laws.gnb.ca nslegislature.ca publications.saskatchewan.ca www.assembly.nl.ca www.canada.ca www.fin.gov.nt.ca www.gov.mb.ca www.gov.nl.ca www.gov.nu.ca www.ontario.ca www.princeedwardisland.ca www.quebec.ca www.revenuquebec.ca www150.statcan.gc.ca www2.gnb.ca'.split(' '));
const rowFields=new Set('year region kind edition_year parameters source scope production_eligible section status source_sha256 rate rule_id complete publication_year publication_status dividend credit gross_up statutory_section effective_from_year year_basis credit_base consolidation_date parameter amount_CAD published_value'.split(' '));
const sourceFields=new Set('url status checked sha256 reference_only cloud_commit delivery_mode cloud_failure'.split(' '));
const kinds=new Set('personal-credit-parameters payroll-contributions qc-personal-annual qc-worker-rule qc-bpa-contribution-rule mb-family-tax-benefit atlantic-low-income-reduction nb-litr-statutory-base nb-index-factor nb-litr-history nl-litr-law nl-litr-base nl-bpa-current nl-index-regulation nl-litr-maximum nl-cpi-index nl-litr-history territorial-employee-payroll-tax nu-payroll-rate-sheet nu-payroll-employer-guide qc-self-qpip-annual qc-self-form-publication qc-self-schedule-r-historical qc-self-schedule-f-historical qc-self-schedule-u-historical qc-individual-hsf-thresholds ownership-legal-reference dividend-rate registered-plan-limit'.split(' '));
const decimal=v=>typeof v==='string'&&/^\d+(?:\.\d{1,8})?$/.test(v)&&Number.isFinite(Number(v));
function publicUrl(value){try{const u=new URL(value);return u.protocol==='https:'&&hosts.has(u.hostname)&&!u.username&&!u.password&&!u.hash;}catch{return false;}}
function validatePersonalReference(raw,progressive){
 const d=JSON.parse(raw);
 if(d.schema!==1||d.production_eligible!==false||d.complete!==false||d.actual_tax_CAD!==null||!Array.isArray(d.rows)||!d.sources||!d.sourceKinds)throw Error('personal reference scope');
 const keys=Object.keys(d.sources),sourceKinds=d.sourceKinds,kindKeys=Object.keys(sourceKinds);
 if(kindKeys.length!==kinds.size||kindKeys.some(k=>!kinds.has(k))||keys.length!==41)throw Error('personal reference source coverage');
 for(const [k,s] of Object.entries(d.sources)){
  if(!/^[A-Z0-9-]+$/.test(k)||Object.keys(s).some(f=>!sourceFields.has(f))||!publicUrl(s.url)||s.status!=='ok'||!Number.isFinite(Date.parse(s.checked))||!/^[a-f0-9]{64}$/.test(s.sha256)||s.cloud_commit!==undefined&&!/^[a-f0-9]{40}$/.test(s.cloud_commit||''))throw Error('personal source identity '+k);
 }
 for(const ks of Object.values(sourceKinds))if(!Array.isArray(ks)||!ks.length||ks.some(k=>!d.sources[k]))throw Error('unknown personal source');
 const counts={},seen=new Set(),used=new Set();
 for(const r of d.rows){
  if(!kinds.has(r.kind)||Object.keys(r).some(k=>!rowFields.has(k))||r.production_eligible===true||r.complete===true||!publicUrl(r.source)||typeof r.scope!=='string'||!r.scope||!['FED','AB','BC','MB','NB','NL','NS','NT','NU','ON','PE','QC','SK','YT','CA-ex-QC'].includes(r.region)||r.year!==undefined&&(!Number.isInteger(r.year)||r.year<1990||r.year>(['registered-plan-limit','payroll-contributions'].includes(r.kind)?2099:2028)))throw Error('personal row scope');
  const matches=sourceKinds[r.kind].filter(k=>d.sources[k].url===r.source);
  if(!matches.length||r.source_sha256!==undefined&&!matches.some(k=>d.sources[k].sha256===r.source_sha256))throw Error('personal row source identity');
  matches.forEach(k=>used.add(k));
  if(r.parameters&&Object.entries(r.parameters).some(([k,v])=>!/^\w+$/.test(k)||!decimal(v)))throw Error('personal parameter invalid');
  for(const k of ['rate','credit','gross_up'])if(r[k]!==undefined&&!decimal(r[k]))throw Error('personal rate invalid');
  if(r.kind==='registered-plan-limit'&&(!['ALDA','DB','DPSP','MP','RRSP','TFSA','YAMPE','YMPE'].includes(r.parameter)||r.amount_CAD!==null&&!decimal(r.amount_CAD)))throw Error('registered plan limit invalid');
  const id=JSON.stringify([r.kind,r.year,r.region,r.edition_year,r.source,r.parameter,r.dividend,r.rule_id]);
  if(seen.has(id))throw Error('duplicate personal reference row');seen.add(id);
  counts[r.kind]=(counts[r.kind]||0)+1;
 }
 if(used.size!==keys.length||counts['personal-credit-parameters']!==56||counts['payroll-contributions']!==progressive.coverage.years.length*2||counts['registered-plan-limit']<272||d.rows.length-counts['registered-plan-limit']-counts['payroll-contributions']!==137)throw Error('personal reference incomplete');
 const limits=d.rows.filter(r=>r.kind==='registered-plan-limit'),limitGroups=[{keys:['MP','DB','RRSP','DPSP','YMPE','YAMPE'],start:1990,end:2028},{keys:['TFSA','ALDA'],start:2009,end:2027}],limitValues=new Map();
 for(const r of limits){const id=r.year+'|'+r.parameter;if(r.region!=='FED'||!Number.isInteger(r.year)||r.scope!=='published statutory annual dollar limit; not individual contribution or deduction room'||r.source!==d.sources['CRA-REGISTERED-LIMITS']?.url||limitValues.has(id))throw Error('registered plan limit identity');const v=r.published_value;if(r.amount_CAD===null?!['-','n/a','(Old limits)','1/9 the money purchase limit'].includes(v):typeof v!=='string'||!/^\$(?:[1-9]\d{0,2}(?:,\d{3})+|\d+)(?:\.\d{2})?$/.test(v)||Number(v.slice(1).replace(/,/g,''))!==Number(r.amount_CAD)||!(Number(r.amount_CAD)>0&&Number(r.amount_CAD)<=10000000))throw Error('registered plan published value');limitValues.set(id,r.amount_CAD===null?null:Number(r.amount_CAD));}
 for(const g of limitGroups){const rs=limits.filter(r=>g.keys.includes(r.parameter)),last=Math.max(...rs.map(r=>r.year));if(last<g.end||rs.length!==(last-g.start+1)*g.keys.length)throw Error('registered plan history coverage');for(let y=g.start;y<=last;y++)for(const k of g.keys)if(!limitValues.has(y+'|'+k))throw Error('registered plan history coverage');}
 for(const y of new Set(limits.map(r=>r.year))){const [mp,dp,ym,ya]=['MP','DPSP','YMPE','YAMPE'].map(k=>limitValues.get(y+'|'+k));if(mp!=null&&dp!=null&&mp!==2*dp||ym!=null&&ya!=null&&ya<=ym)throw Error('registered plan reconciliation');}
 const credit=d.rows.filter(r=>r.kind==='personal-credit-parameters'),regions=[...new Set(progressive.rows.map(r=>r.region))];
 for(const [year,edition] of [[2025,2026],[2026,2026],[2026,2027],[2027,2027]])for(const region of regions)if(credit.filter(r=>r.year===year&&r.edition_year===edition&&r.region===region).length!==1)throw Error('personal credit year/edition coverage');
 const payroll=d.rows.filter(r=>r.kind==='payroll-contributions');
 const payrollURL='https://www.canada.ca/en/revenue-agency/services/forms-publications/payroll/t4127-payroll-deductions-formulas/t4127-jan/t4127-jan-payroll-deductions-formulas-computer-programs.html';
 const payrollYears=progressive.coverage.years;
 if(!Array.isArray(payrollYears)||payrollYears.length<2||!payrollYears.every((y,i)=>Number.isInteger(y)&&(!i||y===payrollYears[i-1]+1))||d.sources['CRA-PAYROLL-CONTRIBUTIONS']?.url!==payrollURL||JSON.stringify(sourceKinds['payroll-contributions'])!=='["CRA-PAYROLL-CONTRIBUTIONS"]'||payroll.some(r=>r.source!==payrollURL||r.scope!=='CRA published payroll parameters, not personal eligibility or proof of enacted status'||r.production_eligible!==false||!payrollYears.includes(r.year)||!['QC','CA-ex-QC'].includes(r.region)))throw Error('payroll source or year scope');
 for(const year of progressive.coverage.years)for(const region of ['QC','CA-ex-QC']){
  const r=payroll.find(x=>x.year===year&&x.region===region),p=r?.parameters;
  const required=['YMPE','YAMPE','basic_exemption','pension_rate','pension_max','pension_base_rate','pension_base_max','pension_first_rate','pension_first_max','pension_second_rate','pension_second_max','EI_insurable_max','EI_employee_rate','EI_employer_rate','EI_employee_max','EI_employer_max',...(region==='QC'?['QPIP_insurable_max','QPIP_employee_rate','QPIP_employer_rate','QPIP_employee_max','QPIP_employer_max']:[])];
  if(!p||Object.keys(p).length!==required.length||!required.every(k=>decimal(p[k])))throw Error('payroll group coverage');
  const n=k=>Number(p[k]),cents=v=>Math.round(v*100),first=n('YMPE')-n('basic_exemption'),second=n('YAMPE')-n('YMPE');
  const rate=k=>n(k)>0&&n(k)<1,product=(amount,r,max)=>rate(r)&&amount>0&&cents(amount*n(r))===cents(n(max));
  if(!(first>0&&second>0)||!product(first,'pension_rate','pension_max')||!product(first,'pension_base_rate','pension_base_max')||!product(first,'pension_first_rate','pension_first_max')||!product(second,'pension_second_rate','pension_second_max')||Math.round(n('pension_rate')*1e8)!==Math.round((n('pension_base_rate')+n('pension_first_rate'))*1e8)||cents(n('pension_max'))!==cents(n('pension_base_max')+n('pension_first_max'))||!product(n('EI_insurable_max'),'EI_employee_rate','EI_employee_max')||!product(n('EI_insurable_max'),'EI_employer_rate','EI_employer_max')||region==='QC'&&(!product(n('QPIP_insurable_max'),'QPIP_employee_rate','QPIP_employee_max')||!product(n('QPIP_insurable_max'),'QPIP_employer_rate','QPIP_employer_max')))throw Error('payroll parameter reconciliation');
 }
 return {sourceCount:keys.length,rows:d.rows.length,counts,creditGroups:56,payrollGroups:payroll.length,production_eligible:false,automaticRefresh:false,automaticRefreshKinds:['registered-plan-limit','payroll-contributions']};
}
module.exports={validatePersonalReference};
