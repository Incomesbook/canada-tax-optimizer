import copy,datetime as dt,html,json,pathlib,tempfile,unittest
import registered_limits_refresh as r

BASE=json.loads((pathlib.Path(__file__).parent/'planner-api'/'personal-reviewed-reference.json').read_text(encoding='utf8'))
def tables(rows):
    vals={(x['year'],x['parameter']):x['published_value'] for x in rows if x['kind']==r.KIND}
    out=[]
    for header,keys,start,_ in r.SHAPES:
        years=sorted({y for y,k in vals if k==keys[0]},reverse=True)
        cells=[header]+[[str(y)]+[vals[y,k] for k in keys] for y in years]
        out.append('<table>'+''.join('<tr>'+''.join('<td>'+html.escape(v)+'</td>' for v in row)+'</tr>' for row in cells)+'</table>')
    return ''.join(out).encode()
class LimitsTests(unittest.TestCase):
    def test_matches_every_reviewed_row(self):
        rows=r.parse_limits(tables(BASE['rows']),2026)
        self.assertEqual(rows,[x for x in BASE['rows'] if x['kind']==r.KIND])
    def test_new_year_and_null_not_zero(self):
        rows=copy.deepcopy(BASE['rows'])
        for header,keys,start,_ in r.SHAPES:
            year=max(x['year'] for x in rows if x.get('parameter')==keys[0])+1
            for key in keys:rows.append(dict(year=year,parameter=key,published_value='-',kind=r.KIND))
        got=r.parse_limits(tables(rows),2026)
        self.assertEqual(len(got),sum(x['kind']==r.KIND for x in rows))
        self.assertIsNone(next(x['amount_CAD'] for x in got if x['year']==max(y['year'] for y in rows if y.get('parameter')=='MP') and x['parameter']=='MP'))
    def test_missing_history_and_bad_arithmetic(self):
        b=tables(BASE['rows'])
        with self.assertRaisesRegex(ValueError,'table identity'):r.parse_limits(b.split(b'</table>')[0]+b'</table>',2026)
        with self.assertRaisesRegex(ValueError,'DPSP/MP'):r.parse_limits(b.replace(b'$18,195',b'$18,196'),2026)
        with self.assertRaisesRegex(ValueError,'years'):r.parse_limits(b.replace(b'<td>1990</td>',b'<td>1989</td>'),2026)
    def test_only_designated_source_and_rows_change(self):
        out=r.updated_snapshot(BASE,tables(BASE['rows']),dt.datetime.now(dt.timezone.utc).isoformat())
        self.assertEqual([x for x in BASE['rows'] if x['kind']!=r.KIND],[x for x in out['rows'] if x['kind']!=r.KIND])
        self.assertEqual({k:v for k,v in BASE['sources'].items() if k!=r.KEY},{k:v for k,v in out['sources'].items() if k!=r.KEY})
        self.assertFalse(out['production_eligible'])
        self.assertIsNone(out['actual_tax_CAD'])
    def test_failure_never_overwrites_snapshot(self):
        with tempfile.TemporaryDirectory() as t:
            p=pathlib.Path(t)/'reference.json';original=json.dumps(BASE).encode();p.write_bytes(original)
            with self.assertRaises(ValueError):r.refresh(p,lambda _:b'<html>changed</html>')
            self.assertEqual(p.read_bytes(),original)
if __name__=='__main__':unittest.main()
