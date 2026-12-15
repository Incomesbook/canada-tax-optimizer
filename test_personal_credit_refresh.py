import unittest,tempfile,pathlib,json,datetime as dt
import personal_credit_refresh as cost
class CreditTests(unittest.TestCase):
    def test_personal_credit_parser_and_ledger_189(self):
        import copy
        header=['','Basic amount','Index rate','LCP rate','LCP amount','CEA','S2','T4 to V1','V1 rate','Abatement','Surtax']
        amounts={'Federal':'BPAF','AB':'23,225','BC':'13,216','MB':'BPAMB','NB':'14,019','NL':'15,495','NS':'12,350','NT':'18,672','NU':'20,170','ON':'13,261','PE':'15,000','QC':'–','SK':'21,411**','YT':'BPAYT','Outside Canada':''}
        rows=[]
        for region,amount in amounts.items():
            r=[region,amount]+['']*9
            if region=='Federal':r[5]='1,540'
            if region=='NB':r[2]='0.026'
            if region=='NL':r[2]='0.033'
            if region=='ON':r[6:9]=['306','0','0']
            if region=='QC':r[9]='0.165'
            rows.append(r)
            if region=='ON':rows.extend([['5,940','0.20','',''],['7,603','0.36','','']])
        table='<table><caption>Table 8.2 Other rates and amounts for 2027</caption>'+''.join('<tr>'+''.join('<td>'+x+'</td>' for x in r)+'</tr>' for r in [header,*rows])+'</table>'
        formula='Where NI* ≤ $186,157, BPAF = $16,879 Where $186,157 < NI* < $265,203, BPAF **= $16,879 - (NI* - $186,157) × ($1,665 / $79,046)*** Where NI* ≥ $265,203, BPAF = $15,214 '
        formula+='Where NI* ≤ $200,000, BPAMB = $15,780 Where $200,000 < NI* < $400,000, BPAMB ** = $15,780 - (NI* - $200,000) × ($15,780 / $200,000)*** Where NI* ≥ $400,000, BPAMB = $0 '
        formula+='V2 = Where A ≤ $20,000, V2 = $0 '
        for lo,hi,cap,base,rate in [(20000,36000,300,0,'0.06'),(36000,48000,450,300,'0.06'),(48000,72000,600,450,'0.25'),(72000,200000,750,600,'0.25'),(200000,None,900,750,'0.25')]:
            condition='Where '+chr(36)+format(lo,',')+' < A'+(' ≤ '+chr(36)+format(hi,',') if hi else '')
            formula+=condition+', V2 = the lesser of: (i) '+chr(36)+str(cap)+'; (ii) '+(chr(36)+str(base)+' + (' if base else '')+rate+' × (A – '+chr(36)+format(lo,',')+')'+(')' if base else '')+' '
        raw=(table+formula+'Note: The Ontario Health Premium').encode('utf-8')
        parsed=cost.parse_personal_credits(raw)
        self.assertEqual(len(parsed),14)
        fed=next(r for r in parsed if r['region']=='FED')
        on=next(r for r in parsed if r['region']=='ON')
        self.assertEqual(fed['parameters']['bpa_max'],'16879')
        self.assertEqual(on['parameters']['premium_5_cap'],'900')
        self.assertFalse(on['production_eligible'])
        self.assertRaises(ValueError,cost.parse_personal_credits,raw.replace(b'1,665',b'1,666'))
        self.assertRaises(ValueError,cost.parse_personal_credits,raw.replace(b'<td>NU</td>',b'<td>XX</td>'))
        self.assertRaises(ValueError,cost.parse_personal_credits,raw.replace(b'$900;',b'$700;'))
    def test_annual_credit_revisions_197(self):
        import copy
        dollar=chr(36)
        text='for 2027 to 2030 taxation years, indexation for personal income tax brackets, and NRTCs is temporarily paused at their 2026 levels. '
        text+='British Columbia S = Where A ≤ @25,570, S is equal to the lesser of: (i) T4; (ii) @690 = Where @25,570 < A ≤ @44,952, S is equal to the lesser of: (i) T4; (ii) @690 – [(A – @25,570) × 3.56%] = Where A > @44,952 = @0 '
        text+='Newfoundland and Labrador announced an increase to the Basic Personal amount (BPA) from @11,188 to @13,094, effective January 1, 2026. For 2027, the BPA is increased to @15,000 plus indexation, resulting in a BPA of @15,495.'
        text=text.replace('@',dollar)
        groups={2026:([['BC','13,216','','','','','575'],['NL','13,094']],[]),2027:([['BC','13,216','','','','','690'],['NL','15,495']],[])}
        r=cost.annual_credit_revisions_197(text,groups,2027)
        self.assertEqual(r[2026,'BC'],r[2027,'BC'])
        self.assertEqual(r[2026,'BC']['annual_reduction_max'],690)
        self.assertEqual(str(r[2026,'BC']['annual_reduction_rate']),'0.0356')
        self.assertEqual(r[2026,'NL'],{'bpa_supersedes':11188})
        self.assertEqual(groups[2026][0][0][6],'575')
        self.assertRaises(ValueError,cost.annual_credit_revisions_197,text.replace('temporarily paused','increased'),groups,2027)
        self.assertRaises(ValueError,cost.annual_credit_revisions_197,text.replace('44,952','45,952'),groups,2027)
        self.assertRaises(ValueError,cost.annual_credit_revisions_197,text.replace('January 1, 2026','July 1, 2026'),groups,2027)
        g=copy.deepcopy(groups);g[2026][0][1][1]='11,188'
        self.assertRaises(ValueError,cost.annual_credit_revisions_197,text,g,2027)
        self.assertEqual(cost.annual_credit_revisions_197(text,groups,2026),{})

    def test_unreviewed_future_edition_no_write_or_fetch(self):
        with tempfile.TemporaryDirectory() as t:
            p=pathlib.Path(t)/'reference.json';before=b'{}';p.write_bytes(before)
            with self.assertRaisesRegex(ValueError,'unreviewed personal credit edition'):
                cost.refresh(p,[2027,2028],lambda _:self.fail('unexpected fetch'))
            self.assertEqual(p.read_bytes(),before)
    def test_partial_or_changed_source_never_overwrites(self):
        with tempfile.TemporaryDirectory() as t:
            p=pathlib.Path(t)/'reference.json';before=(pathlib.Path(__file__).parent/'planner-api'/'personal-reviewed-reference.json').read_bytes();p.write_bytes(before)
            with self.assertRaises(ValueError):cost.refresh(p,[2026,2027],lambda _:b'<html>changed</html>')
            self.assertEqual(p.read_bytes(),before)
    def test_preserves_unrelated_rows_and_sources(self):
        from unittest.mock import patch
        base=json.loads((pathlib.Path(__file__).parent/'planner-api'/'personal-reviewed-reference.json').read_bytes())
        docs={key:(b'synthetic',dt.datetime.now(dt.timezone.utc).isoformat()) for key in cost.EDITIONS}
        def parsed(raw,url):return [r for r in base['rows'] if r['kind']==cost.KIND and r['source']==url]
        with patch.object(cost,'parse_personal_credits',side_effect=parsed):
            out=cost.update(base,docs,[2026,2027])
        self.assertEqual([r for r in out['rows'] if r['kind']!=cost.KIND],[r for r in base['rows'] if r['kind']!=cost.KIND])
        self.assertEqual({k:v for k,v in out['sources'].items() if k not in cost.EDITIONS},{k:v for k,v in base['sources'].items() if k not in cost.EDITIONS})
        self.assertIsNone(out['actual_tax_CAD'])
        self.assertEqual(sum(r['kind']==cost.KIND for r in out['rows']),56)
if __name__=='__main__':unittest.main()
