import copy,datetime as dt,html,json,pathlib,tempfile,unittest
import payroll_reference_refresh as r
BASE=json.loads((pathlib.Path(__file__).parent/'planner-api'/'personal-reviewed-reference.json').read_text(encoding='utf8'))
ROWS=[x for x in BASE['rows'] if x['kind']==r.KIND]
YEARS=sorted({x['year'] for x in ROWS})
def fixture(rows):
    from decimal import Decimal
    out=[]
    def table(title,headers,values):
        return '<table><caption>'+title+'</caption>'+''.join('<tr>'+''.join('<td>'+html.escape(str(v))+'</td>' for v in row)+'</tr>' for row in [headers]+values)+'</table>'
    for y in sorted({x['year'] for x in rows}):
        p={x['region']:x['parameters'] for x in rows if x['year']==y}
        a,b=p['CA-ex-QC'],p['QC']
        labels=['CPP (Canada except QC)','QPP (QC)']
        ym="year's maximum pensionable earnings (ympe)"
        ex='basic exemption'
        ce="year's maximum contributory earnings (ymce)"
        ya="year's additional maximum pensionable earnings (yampe)"
        prefix='Canada Pension Plan / Quebec Pension Plan '
        out.append(table(prefix+str(y)+' contribution rates and amounts',['cpp/qpp',ym,ex,ce,'employee and employer total contribution rate','maximum employee and employer total contribution','ympe before rounding'],[[label,z['YMPE'],z['basic_exemption'],Decimal(z['YMPE'])-Decimal(z['basic_exemption']),z['pension_rate'],z['pension_max'],z['YMPE']] for label,z in zip(labels,(a,b))]))
        for name,term in [('Base','base'),('First additional','first additional')]:
            k='pension_'+('base' if name=='Base' else 'first')
            out.append(table(name+' '+prefix+str(y)+' rates and amounts',['cpp/qpp',ym,term+' employee and employer contribution rate','maximum '+term+' employee and employer contribution'],[[label,z['YMPE'],z[k+'_rate'],z[k+'_max']] for label,z in zip(labels,(a,b))]))
        out.append(table('Second additional '+prefix+str(y)+' rates and amounts',['cpp/qpp',ym,ya,'pensionable earnings subject to second additional contribution','second additional employee and employer contribution rate','maximum second additional employee and employer contribution'],[[label,z['YMPE'],z['YAMPE'],Decimal(z['YAMPE'])-Decimal(z['YMPE']),z['pension_second_rate'],z['pension_second_max']] for label,z in zip(labels,(a,b))]))
        def insurance(title,key,values):
            return table(title+' '+str(y)+' rates and amounts',[key.lower(),'maximum annual insurable earnings','employee contribution rate','employer contribution rate','maximum annual employee premium','maximum annual employer premium'],[[label]+[z[key+'_'+k] for k in ['insurable_max','employee_rate','employer_rate','employee_max','employer_max']] for label,z in values])
        out.append(insurance('Employment Insurance','EI',[('Canada except QC',a),('QC',b)]))
        out.append(insurance('Québec Parental Insurance Plan','QPIP',[('QC',b)]))
    return ''.join(out).encode()
class PayrollTests(unittest.TestCase):
    def test_exact_reviewed_rows(self):
        self.assertEqual(r.parse_payroll_contributions(fixture(ROWS),YEARS[0]),ROWS)
    def test_new_published_year_projection(self):
        y=YEARS[-1]+1
        rows=copy.deepcopy(ROWS)+[dict(copy.deepcopy(x),year=y) for x in ROWS if x['year']==YEARS[-1]]
        self.assertEqual(r.parse_payroll_contributions(fixture(rows),YEARS[0]),rows)
    def test_corrupted_rates_and_missing_tables(self):
        data=fixture(ROWS)
        with self.assertRaisesRegex(ValueError,'pension formula'):r.parse_payroll_contributions(data.replace(b'4230.45',b'4230.46',1),YEARS[0])
        with self.assertRaisesRegex(ValueError,'incomplete payroll'):r.parse_payroll_contributions(data[:data.rfind(b'<table>')],YEARS[0])
    def test_only_payroll_rows_and_source_changed(self):
        out=r.update(BASE,fixture(ROWS),dt.datetime.now(dt.timezone.utc).isoformat(),YEARS)
        self.assertEqual([x for x in BASE['rows'] if x['kind']!=r.KIND],[x for x in out['rows'] if x['kind']!=r.KIND])
        self.assertEqual({k:v for k,v in BASE['sources'].items() if k!=r.KEY},{k:v for k,v in out['sources'].items() if k!=r.KEY})
        self.assertIsNone(out['actual_tax_CAD'])
    def test_fail_closed_and_no_write(self):
        with tempfile.TemporaryDirectory() as t:
            p=pathlib.Path(t)/'reference.json';old=json.dumps(BASE).encode();p.write_bytes(old)
            with self.assertRaises(ValueError):r.refresh(p,YEARS,lambda _:b'<html>changed</html>')
            self.assertEqual(p.read_bytes(),old)
            with self.assertRaisesRegex(ValueError,'edition coverage'):r.refresh(p,YEARS+[YEARS[-1]+1],lambda _:fixture(ROWS))
            self.assertEqual(p.read_bytes(),old)
if __name__=='__main__':unittest.main()
