"""Official T4127 payroll reference refresh; no eligibility or final tax. Parser port of local Account Cost API, same arithmetic and table gates."""
import datetime as dt
import json,os,re,tempfile
from decimal import Decimal
import refresh_catalogues as transport
from cra_code_sources import T4127 as CRA_BRACKET_URL

def payroll_num(value):
    if not re.fullmatch(r'(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,5})?',value):raise ValueError('payroll numeric schema')
    d=Decimal(value.replace(',',''))
    if not 0<=d<=10000000:raise ValueError('payroll number bound')
    return d

def parse_payroll_contributions(raw,current_year):
    tables=transport.tables(raw)
    groups={}
    specs=[
      (r'Canada Pension Plan / Quebec Pension Plan (\d{4}) contribution rates and amounts','total',7),
      (r'Base Canada Pension Plan / Quebec Pension Plan (\d{4}) rates and amounts','base',4),
      (r'First additional Canada Pension Plan / Quebec Pension Plan (\d{4}) rates and amounts','first',4),
      (r'Second additional Canada Pension Plan / Quebec Pension Plan (\d{4}) rates and amounts','second',6),
      (r'Employment Insurance (\d{4}) rates and amounts','ei',6),
      (r'(?:Québec Parental Insurance Plan|Quebec Parental Plan Insurance) (\d{4}) rates and amounts','qpip',6)]
    for caption,rows in tables:
        caption=re.sub(r'^Table 8\.\d+ ','',caption)
        for pattern,key,width in specs:
            z=re.fullmatch(pattern,caption)
            if not z:continue
            y=int(z[1]);g=groups.setdefault(y,{})
            if key in g or len(rows)!=(2 if key=='qpip' else 3) or any(len(x)!=width for x in rows):raise ValueError('payroll table shape')
            h=[x.lower().rstrip('*') for x in rows[0]]
            if key=='total':
                if h[:4]!=['cpp/qpp',"year's maximum pensionable earnings (ympe)",'basic exemption',"year's maximum contributory earnings (ymce)"] or h[4] not in ('employee and employer total contribution rate','employee and employer contribution rate') or h[5] not in ('maximum employee and employer total contribution','maximum employee and employer contribution') or h[6] not in ('ympe before rounding',"year's maximum pensionable earnings (ympe) before rounding"):raise ValueError('CPP total header')
            elif key in ('base','first'):
                term='base' if key=='base' else 'first additional'
                if h!=['cpp/qpp',"year's maximum pensionable earnings (ympe)",term+' employee and employer contribution rate','maximum '+term+' employee and employer contribution']:raise ValueError('CPP component header')
            elif key=='second':
                if h!=['cpp/qpp',"year's maximum pensionable earnings (ympe)","year's additional maximum pensionable earnings (yampe)",'pensionable earnings subject to second additional contribution','second additional employee and employer contribution rate','maximum second additional employee and employer contribution']:raise ValueError('CPP second header')
            else:
                if h[0]!=key or h[1] not in ('maximum annual insurable earnings','annual maximum insurable earnings') or h[2:4]!=['employee contribution rate','employer contribution rate'] or h[4] not in ('maximum annual employee premium','annual maximum employee premium') or h[5] not in ('maximum annual employer premium','annual maximum employer premium'):raise ValueError('insurance header')
            labels=['CPP (Canada except QC)','QPP (QC)'] if key in ('total','base','first','second') else ['Canada except QC','QC'] if key=='ei' else ['QC']
            if [x[0] for x in rows[1:]]!=labels:raise ValueError('payroll regional identity')
            g[key]=[[payroll_num(v) for v in x[1:]] for x in rows[1:]]
    if current_year not in groups:raise ValueError('payroll current year coverage')
    out=[]
    from decimal import ROUND_HALF_UP
    def cents(x):return x.quantize(Decimal('.01'),rounding=ROUND_HALF_UP)
    for y,g in sorted(groups.items()):
        if set(g)!={x[1] for x in specs}:raise ValueError('incomplete payroll tables')
        for i,region in enumerate(('CA-ex-QC','QC')):
            ym,ex,ce,rate,maximum,_=g['total'][i];ym0,base,bmax=g['base'][i];ym1,first,fmax=g['first'][i];ym2,ya,ce2,second,smax=g['second'][i]
            if not (ym==ym0==ym1==ym2 and ym>ex>=0 and ya>ym and ce==ym-ex and ce2==ya-ym and rate==base+first and maximum==bmax+fmax and all(0<r<1 for r in (rate,base,first,second)) and all(cents(a*b)==c for a,b,c in ((ce,rate,maximum),(ce,base,bmax),(ce,first,fmax),(ce2,second,smax)))):raise ValueError('pension formula mismatch')
            emax,er,ee,em,eem=g['ei'][i]
            if not (0<er<1 and 0<ee<1 and emax>0 and cents(emax*er)==em and cents(emax*ee)==eem):raise ValueError('EI formula mismatch')
            fields={'YMPE':ym,'YAMPE':ya,'basic_exemption':ex,'pension_rate':rate,'pension_max':maximum,'pension_base_rate':base,'pension_base_max':bmax,'pension_first_rate':first,'pension_first_max':fmax,'pension_second_rate':second,'pension_second_max':smax,'EI_insurable_max':emax,'EI_employee_rate':er,'EI_employer_rate':ee,'EI_employee_max':em,'EI_employer_max':eem}
            if i:
                qm,qr,qe,qem,qeem=g['qpip'][0]
                if not (qm>0 and 0<qr<1 and 0<qe<1 and cents(qm*qr)==qem and cents(qm*qe)==qeem):raise ValueError('QPIP formula mismatch')
                fields.update(QPIP_insurable_max=qm,QPIP_employee_rate=qr,QPIP_employer_rate=qe,QPIP_employee_max=qem,QPIP_employer_max=qeem)
            out.append({'year':y,'region':region,'kind':'payroll-contributions','parameters':{k:str(v) for k,v in fields.items()},'source':CRA_BRACKET_URL,'scope':'CRA published payroll parameters, not personal eligibility or proof of enacted status','production_eligible':False})
    return out

KEY='CRA-PAYROLL-CONTRIBUTIONS'
KIND='payroll-contributions'

def update(old, raw, checked, years):
    if old.get('schema')!=1 or old.get('production_eligible') is not False or old.get('complete') is not False or 'actual_tax_CAD' not in old or old['actual_tax_CAD'] is not None:
        raise ValueError('reviewed scope')
    if old['sourceKinds'].get(KIND)!=[KEY] or old['sources'][KEY].get('url')!=CRA_BRACKET_URL:
        raise ValueError('payroll source identity')
    t=dt.datetime.fromisoformat(checked)
    if t.tzinfo is None or t>dt.datetime.now(dt.timezone.utc)+dt.timedelta(minutes=5) or t<dt.datetime.fromisoformat(old['sources'][KEY]['checked']):
        raise ValueError('payroll observation time')
    if not isinstance(years,list) or len(years)<2 or any(type(y) is not int for y in years) or years!=list(range(years[0],years[-1]+1)) or t.year not in years:
        raise ValueError('payroll active years')
    rows=parse_payroll_contributions(raw,t.year)
    expected={(y,r) for y in years for r in ('CA-ex-QC','QC')}
    if len(rows)!=len(expected) or {(r['year'],r['region']) for r in rows}!=expected:
        raise ValueError('payroll edition coverage')
    # Active projection only: older editions remain in immutable Git history.
    # Never attach fresh source provenance to a row not present in fetched bytes.
    out=dict(old)
    out['sources']={**old['sources'],KEY:{'url':CRA_BRACKET_URL,'status':'ok','checked':checked,'sha256':transport.sha(raw)}}
    out['rows']=[]
    inserted=False
    for r in old['rows']:
        if r['kind']==KIND:
            if not inserted:out['rows'].extend(rows);inserted=True
        else:out['rows'].append(r)
    if not inserted:raise ValueError('prior payroll scope missing')
    return out

def refresh(path, years, fetch=transport.download):
    old=path.read_bytes()
    raw=fetch(CRA_BRACKET_URL)
    out=update(json.loads(old),raw,dt.datetime.now(dt.timezone.utc).isoformat(),years)
    data=(json.dumps(out,ensure_ascii=False,separators=(',',':'))+'\n').encode('utf8')
    fd,tmp=tempfile.mkstemp(prefix=path.name+'.',suffix='.tmp',dir=path.parent)
    try:
        with os.fdopen(fd,'wb') as f:f.write(data);f.flush();os.fsync(f.fileno())
        if path.read_bytes()!=old:raise ValueError('concurrent reference change')
        os.replace(tmp,path)
        if path.read_bytes()!=data:raise ValueError('reference readback')
    finally:
        if os.path.exists(tmp):os.unlink(tmp)
    print(KEY,len([r for r in out['rows'] if r['kind']==KIND]),out['sources'][KEY]['sha256'],flush=True)
    return out

if __name__=='__main__':
    manifest=json.loads((transport.DATA/'manifest.json').read_bytes())
    if manifest.get('errors'):raise ValueError('incomplete source manifest')
    refresh(transport.ROOT/'planner-api'/'personal-reviewed-reference.json',manifest['sources']['CRA-PROGRESSIVE']['activeYears'])
