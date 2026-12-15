'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {projectProgressive}=require('./progressive-reference.cjs'),{mergeReviewedQC}=require('./qc-reference.cjs');
const root=path.resolve(__dirname,'..'),read=p=>fs.readFileSync(path.join(root,p));
const base=projectProgressive(read('catalogues/cra-progressive.json'),require('../catalogues/manifest.json')),review=read('planner-api/qc-reviewed-brackets.json');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
function fixture(){
 const qc=JSON.parse(review),source='https://cdn-contenu.quebec.ca/test',ss='a'.repeat(64),rows=[...base.rows,...qc.rows],groups=new Map();
 for(const r of rows){const key=r.year+'|'+r.region;if(!groups.has(key))groups.set(key,[]);groups.get(key).push(r);}
 const ts=qc.rows.filter(r=>r.lower_CAD===0).map(r=>({year:r.year,region:'QC',production_eligible:false,source,source_sha256:ss,thresholds_CAD:qc.rows.filter(x=>x.year===r.year&&x.upper_CAD!==null).map(x=>x.upper_CAD)}));
 const fp=[...groups.values()].map(rs=>({year:rs[0].year,region:rs[0].region,bands:rs.length,fingerprint:sha(JSON.stringify(rs.map(r=>[String(r.lower_CAD),r.upper_CAD===null?null:String(r.upper_CAD),r.rate.replace(/0+$/,'')]))),threshold_fingerprint:sha(JSON.stringify(rs.filter(r=>r.upper_CAD!==null).map(r=>r.upper_CAD)))}));
 const client={open_sources:{},detail_index:{}},details={};
 for(const [name,rows] of [['qc_finance_thresholds',ts],['bracket_crosscheck',fp]]){
  const b=Buffer.from(JSON.stringify(rows));details[name]=b;client.open_sources[name]={status:'ok',production_eligible:false,source,sha256:ss,checked:'2026-12-14T00:00:00Z'};client.detail_index[name]={total:rows.length,pages:[{path:'tax_details/'+name+'/0.json',offset:0,count:rows.length,bytes:b.length,sha256:sha(b)}]};
 }
 return {client,details};
}
test('reviewed QC completes bracket coverage without final tax or refreshed timestamps',()=>{
 const {client,details}=fixture(),p=mergeReviewedQC(base,review,client,details);
 assert.equal(p.coverage.regionalGroups,26);assert.equal(p.bracketCrosscheck.matched,28);assert.deepEqual(p.missingRegions,[]);assert.equal(p.production_eligible,false);assert.equal(p.complete,false);assert.equal(p.reviewedQc.automaticRateRefresh,false);assert.deepEqual(p.sources['QC-TAX-BRACKETS'],JSON.parse(review).sources['QC-TAX-BRACKETS']);
});
test('changed QC rates cannot pass current fingerprints',()=>{const {client,details}=fixture(),qc=JSON.parse(review);qc.rows[0].rate='0.15';assert.throws(()=>mergeReviewedQC(base,Buffer.from(JSON.stringify(qc)),client,details),/cross-check mismatch/);});
test('corrupted official threshold detail rejected',()=>{const {client,details}=fixture();details.qc_finance_thresholds=Buffer.concat([details.qc_finance_thresholds,Buffer.from(' ')]);assert.throws(()=>mergeReviewedQC(base,review,client,details),/detail integrity/);});
test('new official thresholds require reviewed rates',()=>{const {client,details}=fixture(),ts=JSON.parse(details.qc_finance_thresholds);ts[0].thresholds_CAD[0]++;const b=Buffer.from(JSON.stringify(ts));details.qc_finance_thresholds=b;Object.assign(client.detail_index.qc_finance_thresholds.pages[0],{bytes:b.length,sha256:sha(b)});assert.throws(()=>mergeReviewedQC(base,review,client,details),/official threshold mismatch/);});

test('QC future-year publication flag required',()=>{const {client,details}=fixture(),qc=JSON.parse(review);delete qc.sources['QC-EMPLOYER-CHANGES'].publication_status;assert.throws(()=>mergeReviewedQC(base,Buffer.from(JSON.stringify(qc)),client,details),/publication not established/);});
