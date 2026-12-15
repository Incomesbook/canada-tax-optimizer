'use strict';
const test=require('node:test'),a=require('node:assert/strict');
const {assessSojourner250:r}=require('./statutory-calculation.cjs');
const stay=(start,endExclusive,classification='sojourning-assumed')=>({start,endExclusive,classification,evidenceRef:'synthetic-stay'});
const facts=()=>({schema:'canada-sojourner-facts/v1',taxYear:2026,purpose:'ITA-Part-I',classificationBasis:'hypothetical-reviewed-predicate-facts',factualResidence:'not-factually-resident-at-any-time-assumed',otherDeeming:'250-1-b-c-d-d1-f-g-and-250-2-reviewed-not-applicable-assumed',presenceCoverage:'complete-calendar-year-reviewed-assumed',stays:[stay('2026-01-01','2026-07-03')],treaty:{status:'no-displacement-entire-year-assumed',grandfather1998Review:'not-needed-for-no-displacement',evidenceRef:'synthetic-treaty'},evidenceRef:'synthetic-case'});
test('183 days exact threshold and shared route',()=>{const x=r(facts());a.equal(x.sojournDays,183);a.equal(x.finalCandidate,'deemed-250-1');a.equal(x.route.route,'resident-part-I');a.equal(x.actualResidency,null);a.equal(x.actualTaxCAD,null);a.equal(x.production_eligible,false);a.ok(x.downstream.includes('federal-surtax-section-120-review'))});
test('182 days not deemed if other predicates resolved',()=>{const f=facts();f.stays[0].endExclusive='2026-07-02';const x=r(f);a.equal(x.sojournDays,182);a.equal(x.finalCandidate,'nonresident');a.equal(x.route.route,'nonresident-part-I-review')});
test('184 days',()=>{const f=facts();f.stays[0].endExclusive='2026-07-04';a.equal(r(f).finalCandidate,'deemed-250-1')});
test('commuter presence does not count',()=>{const f=facts();f.stays=[stay('2026-01-01','2027-01-01','presence-not-sojourning-assumed')];const x=r(f);a.equal(x.sojournDays,0);a.equal(x.nonSojournPresenceDays,365);a.equal(x.finalCandidate,'nonresident')});
test('sum separated classified stays',()=>{const f=facts();f.stays=[stay('2026-01-01','2026-04-01'),stay('2026-04-01','2026-05-01','presence-not-sojourning-assumed'),stay('2026-07-01','2026-10-02')];const x=r(f);a.equal(x.sojournDays,183);a.equal(x.nonSojournPresenceDays,30)});
test('no stays with explicit complete coverage',()=>{const f=facts();f.stays=[];a.equal(r(f).finalCandidate,'nonresident')});
test('treaty displaces domestic deemed residence',()=>{const f=facts();f.treaty.status='foreign-exclusive-entire-year-assumed';f.treaty.grandfather1998Review='reviewed-not-applicable-assumed';const x=r(f);a.equal(x.domesticCandidate,'deemed-250-1');a.equal(x.finalCandidate,'deemed-nonresident-250-5');a.equal(x.route.route,'nonresident-part-I-review')});
test('treaty does not invent domestic residence below threshold',()=>{const f=facts();f.stays=[];f.treaty.status='foreign-exclusive-entire-year-assumed';f.treaty.grandfather1998Review='reviewed-not-applicable-assumed';a.equal(r(f).finalCandidate,'nonresident')});
for(const [name,mutate] of [
 ['factual resident',f=>f.factualResidence='resident'],['part-year factual',f=>f.factualResidence='part-year'],
 ['other deeming unknown',f=>f.otherDeeming='unknown'],['partial presence inventory',f=>f.presenceCoverage='partial'],
 ['unreviewed year',f=>f.taxYear=2027],['wrong tax',f=>f.purpose='GST-HST'],['unknown stay class',f=>f.stays[0].classification='unknown'],
 ['overlap',f=>f.stays.push(stay('2026-07-02','2026-08-01'))],['same day duplicate',f=>f.stays.push({...f.stays[0]})],
 ['outside calendar',f=>f.stays[0].start='2025-12-31'],['invalid date',f=>f.stays[0].start='2026-02-30'],
 ['end after year',f=>f.stays[0].endExclusive='2027-01-02'],['reversed',f=>f.stays[0].endExclusive='2026-01-01'],
 ['missing evidence',f=>f.stays[0].evidenceRef=''],['treaty unknown',f=>f.treaty.status='unknown'],
 ['treaty transition',f=>f.treaty.status='part-year'],['grandfather unresolved',f=>f.treaty.status='foreign-exclusive-entire-year-assumed'],
 ['actual claim',f=>f.classificationBasis='actual-user-claim']
])test(name,()=>{const f=facts();mutate(f);const x=r(f);a.equal(x.status,'unavailable');a.equal(x.finalCandidate,null);a.equal(x.actualTaxCAD,null)});
