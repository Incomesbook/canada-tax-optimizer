import copy,datetime as dt,json,pathlib,tempfile,unittest
from unittest.mock import patch
import corporate_rate_refresh as r
BASE=json.loads((pathlib.Path(__file__).parent/'planner-api'/'corporate-reviewed-reference.json').read_bytes())
def fixture(url):
    def tr(xs):return '<tr>'+''.join('<td>'+str(x)+'</td>' for x in xs)+'</tr>'
    if url==r.CORP_RATE_URL:
        names=['British Columbia','Manitoba','New Brunswick','Newfoundland and Labrador','Northwest Territories','Nova Scotia','Nunavut','Ontario','Prince Edward Island','Saskatchewan','Yukon']
        return ('After the general tax reduction, the net tax rate is 15% For Canadian-controlled private corporations claiming the small business deduction, the net tax rate is 9% <table>'+tr(['Province or territory','Lower rate','Higher rate','Business limit'])+''.join(tr([n,'2.2% Footnote 1' if n=='Ontario' else 'nil' if n=='Manitoba' else '2%','11.5%' if n=='Ontario' else '12%','$700,000' if n=='Nova Scotia' else '$500,000']) for n in names)+'</table> Footnote 1 Reduced from 3.2%, effective July 1, 2026').encode()
    if url==r.NL_CORP_URL:return b'The lower rate of Newfoundland and Labrador income tax is : 2.5%, effective January 1, 2024 2%, effective January 1, 2026 1.5% effective January 1, 2027 1% effective January 1, 2028 If the rate changes during the tax year'
    if url==r.FED_LIMIT_URL:return b'maximum allowable business limit for a corporation that is not associated with any other corporation is $500,000'
    if url==r.AB_CORP_URL:return ('<table>'+tr(['Effective dates','General corporate tax rate','Small business rate','x','y','Annual business limit','z'])+tr(['Current (effective July 1, 2020)','8%','2%','x','y','$500,000','z'])+'</table>').encode()
    if url==r.QC_CORP_URL:return b'reduction in the 11.5% general income tax rate applies to the first $500,000 of annual income For taxation years beginning after April 29, 2026, the SBD rate will be increased from 8.3% to 9.3% minimum tax rate applicable to eligible income will be reduced from 3.2% to 2.2%'
    raise AssertionError(url)
class CorporateTests(unittest.TestCase):
    def test_observation_year_not_effective_date(self):
        for year in [2026,2027,2030]:
            rows=[x for u,parser in r.PARSERS.values() for x in parser(fixture(u),year)]
            self.assertEqual(len(rows),16)
            self.assertEqual({x['year'] for x in rows},{year})
            self.assertEqual({x['region'] for x in rows if x['kind']=='corporate-regional-rates'},r.REGIONS)
            qc=next(x for x in rows if x['region']=='QC')
            self.assertEqual(qc['small_effective'],'2026-04-30')
            self.assertTrue(qc['small_effective_on_year_start'])
            self.assertEqual(next(x for x in rows if x['kind']=='corporate-small-schedule')['schedule'][-1],{'effective':'2028-01-01','rate':'0.01'})
    def test_bad_schema_and_transitions(self):
        with self.assertRaises(ValueError):r.parse_regional_corp_rates(fixture(r.CORP_RATE_URL).replace(b'Ontario',b'Alberta'),2026)
        with self.assertRaises(ValueError):r.parse_qc_corp_rates(fixture(r.QC_CORP_URL).replace(b'beginning after',b'beginning before'),2026)
        with self.assertRaises(ValueError):r.parse_nl_corp_schedule(fixture(r.NL_CORP_URL).replace(b'January 1, 2028',b'January 1, 2026'),2026)
    def test_preserve_other_rows_and_shared_url_sources(self):
        docs={u:(fixture(u),dt.datetime.now(dt.timezone.utc).isoformat()) for u,_ in r.PARSERS.values()}
        # Isolate the projection test from the deliberately synthetic parser fixture.
        def parser_for(key,url):
            kind={'CRA-CORP-RATES':'corporate-rates','CRA-BUSINESS-LIMIT':'corporate-business-limit','NL-CORP-SCHEDULE':'corporate-small-schedule'}.get(key,'corporate-regional-rates')
            return lambda raw,year:[dict(x,year=year) for x in BASE['rows'] if x['kind']==kind and x['source']==url]
        parsers={k:(u,parser_for(k,u)) for k,(u,_) in r.PARSERS.items()}
        with patch.object(r,'PARSERS',parsers):out=r.update({**BASE,'refreshAttempt':{'status':'retained-last-verified'}},docs)
        self.assertNotIn('refreshAttempt',out)
        self.assertEqual([x for x in out['rows'] if x['kind'] not in r.KINDS],[x for x in BASE['rows'] if x['kind'] not in r.KINDS])
        self.assertEqual({k:v for k,v in out['sources'].items() if k not in r.PARSERS},{k:v for k,v in BASE['sources'].items() if k not in r.PARSERS})
        self.assertIsNone(out['actual_tax_CAD'])
        self.assertEqual(out['sources']['CRA-CORP-RATES']['sha256'],out['sources']['CRA-CORP-REGIONAL']['sha256'])
    def test_failure_atomic_and_unapproved_url(self):
        with tempfile.TemporaryDirectory() as t:
            p=pathlib.Path(t)/'reference.json';old=json.dumps(BASE).encode();p.write_bytes(old)
            with self.assertRaises(ValueError):r.refresh(p,lambda _:b'<html>changed</html>')
            self.assertEqual(p.read_bytes(),old)
        with self.assertRaisesRegex(ValueError,'unapproved'):r.fetch_official('https://www.alberta.ca/not-reviewed')
    def test_http_403_retains_exact_corporate_snapshot(self):
        from urllib.error import HTTPError
        for url,stage in [(r.QC_CORP_URL,'document'),(r.AB_CORP_URL,'robots'),(r.CORP_RATE_URL,'document')]:
            with tempfile.TemporaryDirectory() as t:
                p=pathlib.Path(t)/'reference.json';p.write_bytes(json.dumps(BASE).encode())
                def fetch(u):
                    if u==url:raise HTTPError(u if stage=='document' else 'https://'+r.urlsplit(u).hostname+'/robots.txt',403,'Forbidden',None,None)
                    return fixture(u)
                out=r.refresh(p,fetch,allow_retention=True)
                self.assertEqual(out['rows'],BASE['rows']);self.assertEqual(out['sources'],BASE['sources'])
                a=out['refreshAttempt'];self.assertEqual(a['status'],'retained-last-verified')
                self.assertEqual(a['failures'],[{'sourceKey':k,'stage':stage,'httpStatus':403} for k in sorted(r.PARSERS) if r.PARSERS[k][0]==url])
                self.assertEqual(json.loads(p.read_bytes()),out)
    def test_other_http_errors_or_unapproved_target_fail_closed(self):
        from urllib.error import HTTPError
        for code,target in [(429,r.QC_CORP_URL),(403,'https://example.invalid/'),(500,r.QC_CORP_URL)]:
            with tempfile.TemporaryDirectory() as t:
                p=pathlib.Path(t)/'reference.json';old=json.dumps(BASE).encode();p.write_bytes(old)
                def fetch(u):
                    if u==r.QC_CORP_URL:raise HTTPError(target,code,'Error',None,None)
                    return fixture(u)
                with self.assertRaises(HTTPError):r.refresh(p,fetch,allow_retention=True)
                self.assertEqual(p.read_bytes(),old)
    def test_undated_changed_rate_rejected(self):
        docs={u:(fixture(u),dt.datetime.now(dt.timezone.utc).isoformat()) for u,_ in r.PARSERS.values()}
        with self.assertRaisesRegex(ValueError,'changed rate requires dated transition evidence'):r.update(BASE,docs)
    def test_no_removed_schedule_dates(self):
        docs={u:(fixture(u),dt.datetime.now(dt.timezone.utc).isoformat()) for u,_ in r.PARSERS.values()}
        old=copy.deepcopy(BASE)
        schedule=next(x for x in old['rows'] if x['kind']=='corporate-small-schedule')
        schedule['schedule'].append({'effective':'2099-01-01','rate':'0.01'})
        with self.assertRaisesRegex(ValueError,'schedule history'):r.update(old,docs)
if __name__=='__main__':unittest.main()
