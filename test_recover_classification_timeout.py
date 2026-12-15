import datetime as dt
import hashlib
import json
import pathlib
import subprocess
import tempfile
import unittest
import recover_classification_timeout as r

def encode(x):return (json.dumps(x,separators=(',',':'))+'\n').encode()
def ref(path,raw):return {'path':path,'bytes':len(raw),'sha256':hashlib.sha256(raw).hexdigest()}
class RecoveryTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.root=pathlib.Path(self.tmp.name).resolve()
        self.addCleanup(self.tmp.cleanup)
        self.run_git('init','-q')
        self.run_git('config','user.name','Fixture')
        self.run_git('config','user.email','fixture@example.invalid')
        self.run_git('config','core.autocrlf','false')
        self.now=dt.datetime(2026,12,15,15,0,tzinfo=dt.timezone.utc)
        self.prior={'schema':1,'checkedUtc':(self.now-dt.timedelta(hours=2)).isoformat(),'sources':{},'errors':{}}
        for k,filename in [('EMPLOYMENT','employment'),('NOC','noc'),('NUANS','nuans'),('CRA-PROGRESSIVE','cra-progressive'),('OTHER','other')]:
            name='catalogues/'+filename+'.json';raw=encode({'kind':k,'rows':[1]})
            self.write(name,raw);self.prior['sources'][k]={'kind':k,'data':ref(name,raw)}
        self.write(r.MANIFEST,encode(self.prior))
        self.run_git('add','--','catalogues')
        self.run_git('commit','-qm','Verified fixture')
        self.failed=json.loads(json.dumps(self.prior))
        self.failed['checkedUtc']=self.now.isoformat()
        self.failed['errors']={'EMPLOYMENT':'The read operation timed out'}
        other=encode({'kind':'OTHER','rows':[1,2]})
        self.write('catalogues/other.json',other)
        self.failed['sources']['OTHER']['data']=ref('catalogues/other.json',other)
        self.write(r.MANIFEST,encode(self.failed))
    def run_git(self,*args):return r.git(self.root,*args)
    def write(self,rel,raw):
        p=self.root/rel;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(raw)
    def reject_without_mutation(self,expected):
        self.write(r.MANIFEST,encode(self.failed))
        before=(self.root/r.MANIFEST).read_bytes()
        other=(self.root/'catalogues/other.json').read_bytes()
        with self.assertRaisesRegex(ValueError,expected):r.recover(self.root,self.now)
        self.assertEqual((self.root/r.MANIFEST).read_bytes(),before)
        self.assertEqual((self.root/'catalogues/other.json').read_bytes(),other)
    def test_exact_retained_snapshot_and_original_date(self):
        out=r.recover(self.root,self.now)
        self.assertEqual(out['checkedUtc'],self.prior['checkedUtc'])
        self.assertEqual(out['sources'],self.prior['sources'])
        self.assertEqual(out['errors'],{})
        self.assertEqual(out['refreshAttempt']['status'],'retained-last-verified')
        self.assertEqual(out['refreshAttempt']['failedSources'],['EMPLOYMENT'])
        self.assertEqual(out['refreshAttempt']['attemptedUtc'],self.failed['checkedUtc'])
        self.assertEqual(out['refreshAttempt']['retainedCommit'],self.run_git('rev-parse','HEAD').decode().strip())
        self.assertEqual(self.run_git('diff','--name-only','HEAD','--','catalogues').decode().strip(),r.MANIFEST)
        self.assertEqual((self.root/'catalogues/other.json').read_bytes(),self.run_git('show','HEAD:catalogues/other.json'))
    def test_noc_and_employment_transient_timeouts(self):
        self.failed['errors']['NOC']='The read operation timed out'
        self.write(r.MANIFEST,encode(self.failed))
        out=r.recover(self.root,self.now)
        self.assertEqual(out['refreshAttempt']['failedSources'],['EMPLOYMENT','NOC'])
        self.assertEqual(out['refreshAttempt']['reason'],'classification-transient-timeout')
        self.assertEqual(out['checkedUtc'],self.prior['checkedUtc'])
        self.assertEqual(out['sources'],self.prior['sources'])
    def test_noc_only_transient_timeout(self):
        self.failed['errors']={'NOC':'timed out'}
        self.write(r.MANIFEST,encode(self.failed))
        self.assertEqual(r.recover(self.root,self.now)['refreshAttempt']['failedSources'],['NOC'])
    def test_known_gateway_failure_retains_verified_snapshot(self):
        self.failed['errors']={'EMPLOYMENT':'HTTP Error 502: Bad Gateway','NOC':'HTTP Error 504: Gateway Timeout'}
        self.write(r.MANIFEST,encode(self.failed))
        out=r.recover(self.root,self.now)
        self.assertEqual(out['refreshAttempt']['reason'],'classification-transient-delivery-failure')
        self.assertEqual(out['refreshAttempt']['failedSources'],['EMPLOYMENT','NOC'])
        self.assertEqual(out['checkedUtc'],self.prior['checkedUtc']);self.assertEqual(out['sources'],self.prior['sources'])
    def test_nuans_and_other_reviewed_delivery_failures(self):
        self.failed['errors']={'NUANS':'<urlopen error timed out>','EMPLOYMENT':'The read operation timed out','NOC':'HTTP Error 503: Service Unavailable'}
        self.write(r.MANIFEST,encode(self.failed))
        out=r.recover(self.root,self.now)
        self.assertEqual(out['refreshAttempt']['failedSources'],['EMPLOYMENT','NOC','NUANS'])
        self.assertEqual(out['sources'],self.prior['sources'])
        self.assertEqual(out['checkedUtc'],self.prior['checkedUtc'])
    def test_no_policy_error_or_unapproved_failures(self):
        for errors in [{'EMPLOYMENT':'robots denied'},{'EMPLOYMENT':'The read operation timed out','CRA-PROGRESSIVE':'timeout'},{'OTHER':'timed out'},{'EMPLOYMENT':'timed out','NOC':'robots denied'},{'NOC':'schema changed'},{'EMPLOYMENT':'HTTP Error 403: Forbidden'},{'NOC':'HTTP Error 429: Too Many Requests'},{'OTHER':'HTTP Error 502: Bad Gateway'},{'NUANS':'robots denied'},{'NUANS':'HTTP Error 403: Forbidden'},{'NUANS':'HTTP Error 429: Too Many Requests'},{'NUANS':'NUANS coverage'}]:
            self.failed['errors']=errors
            self.reject_without_mutation('not a recoverable')
    def test_no_changed_tax_bands(self):
        data=encode({'kind':'CRA-PROGRESSIVE','rows':[2]})
        self.write('catalogues/cra-progressive.json',data)
        self.failed['sources']['CRA-PROGRESSIVE']['data']=ref('catalogues/cra-progressive.json',data)
        self.reject_without_mutation('tax bracket data changed')
    def test_no_expired_retention(self):
        self.now+=dt.timedelta(hours=49)
        self.failed['checkedUtc']=self.now.isoformat()
        self.reject_without_mutation('freshness window')
    def test_no_untracked_artifact(self):
        self.write('catalogues/untracked.json',b'{}')
        self.reject_without_mutation('untracked classification files')
    def test_no_falsely_replaced_failed_source(self):
        self.failed['sources']['EMPLOYMENT']['count']=99
        self.reject_without_mutation('failed-source identity')
    def test_no_falsely_replaced_second_failed_source(self):
        self.failed['errors']['NOC']='timed out'
        self.failed['sources']['NOC']['count']=99
        self.reject_without_mutation('failed-source identity')
    def test_no_bad_prior_hash(self):
        self.prior['sources']['OTHER']['data']['sha256']='0'*64
        self.write(r.MANIFEST,encode(self.prior))
        self.run_git('add','--',r.MANIFEST)
        self.run_git('commit','-qm','Bad fixture reference')
        self.reject_without_mutation('classification artifact hash')
if __name__=='__main__':unittest.main()
