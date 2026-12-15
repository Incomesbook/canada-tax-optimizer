"""Official CRA T4127 personal credit reference refresh; reviewed 2026/2027 editions only. Port of the local Account Cost API parser."""
import datetime as dt
import json,os,re,tempfile
from decimal import Decimal
import refresh_catalogues as transport
from payroll_reference_refresh import payroll_num,CRA_BRACKET_URL

PERSONAL_CREDIT_ARCHIVE_2026='https://www.canada.ca/en/revenue-agency/services/forms-publications/payroll/payroll-deductions-t4127-payroll-deductions-formulas/t4127-jan-122nd-edition-effective-january-1-2026/t4127-jan-payroll-deductions-formulas-computer-programs.html'
PERSONAL_CREDIT_SCOPE='published-personal-credit-parameters-not-eligibility'

def legal_one(items):
    if len(items)!=1:raise ValueError('legal source identity')
    return items[0]

def annual_credit_revisions_197(text,groups,edition):
    # Historical payroll table values are not amended annual-return parameters.
    # Only the 124th edition expressly reconciles these two years.
    if edition!=2027 or not {2026,2027}.issubset(groups):return {}
    by_year={y:{r[0]:r for r in groups[y][0]} for y in (2026,2027)}
    freeze='for 2027 to 2030 taxation years, indexation for personal income tax brackets, and NRTCs is temporarily paused at their 2026 levels'
    if text.count(freeze)!=1:raise ValueError('BC annual indexation evidence')
    pat=r'British Columbia S = Where A ≤ [\x24]([\d,]+), S is equal to the lesser of: \(i\) T4; \(ii\) [\x24]([\d,]+) = Where [\x24]([\d,]+) < A ≤ [\x24]([\d,]+), S is equal to the lesser of: \(i\) T4; \(ii\) [\x24]([\d,]+) – \[\(A – [\x24]([\d,]+)\) × ([\d.]+)%\] = Where A > [\x24]([\d,]+) = [\x24]0'
    lo,maximum,lo2,hi,maximum2,lo3,rate,hi2=map(payroll_num,legal_one(re.findall(pat,text)))
    rate/=100
    if not (lo==lo2==lo3<hi==hi2 and maximum==maximum2 and maximum==payroll_num(by_year[2027]['BC'][6]) and 0<maximum<10000 and 0<rate<1 and abs((hi-lo)*rate-maximum)<=rate and by_year[2026]['BC'][1]==by_year[2027]['BC'][1]):raise ValueError('BC annual reduction reconciliation')
    nl=legal_one(re.findall(r'Newfoundland and Labrador announced an increase to the Basic Personal amount \(BPA\) from [\x24]([\d,]+) to [\x24]([\d,]+), effective January 1, 2026\. For 2027, the BPA is increased to [\x24][\d,]+ plus indexation, resulting in a BPA of [\x24]([\d,]+)\.',text))
    old,new,next_year=map(payroll_num,nl)
    if not (0<old<new<=next_year<=100000 and new==payroll_num(by_year[2026]['NL'][1]) and next_year==payroll_num(by_year[2027]['NL'][1])):raise ValueError('NL annual revision reconciliation')
    annual={'annual_reduction_max':int(maximum),'annual_reduction_start':int(lo),'annual_reduction_rate':rate,'annual_reduction_end':int(hi)}
    return {(2026,'BC'):annual,(2027,'BC'):annual,(2026,'NL'):{'bpa_supersedes':int(old)}}

def parse_personal_credits(raw,source=CRA_BRACKET_URL):
    t=transport.text(raw.decode('utf-8-sig'));tables=transport.tables(raw)
    groups={}
    for caption,rows in tables:
        z=re.fullmatch(r'Table 8\.\d+ Other rates and amounts for (\d{4})',caption)
        if not z:continue
        year=int(z[1])
        if year in groups or rows[0]!=['','Basic amount','Index rate','LCP rate','LCP amount','CEA','S2','T4 to V1','V1 rate','Abatement','Surtax']:raise ValueError('personal credit table identity')
        labels=['Federal','AB','BC','MB','NB','NL','NS','NT','NU','ON','PE','QC','SK','YT','Outside Canada']
        full=[r for r in rows[1:] if len(r)==11]
        if [r[0] for r in full]!=labels:raise ValueError('personal credit regional coverage')
        on=rows.index(next(r for r in full if r[0]=='ON'))
        extra=rows[on+1:on+3]
        if len(rows)!=18 or any(len(r)!=4 or r[2:]!=['',''] for r in extra):raise ValueError('Ontario surtax table shape')
        groups[year]=(full,extra)
    if not groups:raise ValueError('personal credit table missing')
    edition=max(groups)
    revisions=annual_credit_revisions_197(t,groups,edition)
    # The formula belongs to the edition year, not the historical table.
    def phase(symbol):
        z=legal_one(re.findall(r'Where NI\* ≤ \$([\d,]+), '+symbol+r' = \$([\d,]+) Where \$([\d,]+) < NI\* < \$([\d,]+), '+symbol+r' \*\*\s*= \$([\d,]+) - \(NI\* - \$([\d,]+)\) × \(\$([\d,]+) / \$([\d,]+)\)\*+ Where NI\* ≥ \$([\d,]+), '+symbol+r' = \$([\d,]+)',t))
        lo,maximum,lo2,hi,maximum2,lo3,delta,denom,hi2,minimum=map(lambda x:int(payroll_num(x)),z)
        if not (lo==lo2==lo3<hi==hi2 and maximum==maximum2 and maximum-minimum==delta and hi-lo==denom and 0<=minimum<=maximum<=100000):raise ValueError('personal credit phaseout reconciliation')
        return {'bpa_max':maximum,'bpa_min':minimum,'bpa_phase_start':lo,'bpa_phase_end':hi}
    fed=phase('BPAF');mb=phase('BPAMB')
    # Parse the complete Ontario premium schedule and verify shape/continuity.
    segment=legal_one(re.findall(r'V2 = Where A ≤ \$([\d,]+), V2 = \$0 (.*?) Note: The Ontario Health Premium',t))
    zero=int(payroll_num(segment[0]))
    pat=r'Where \$([\d,]+) < A(?: ≤ \$([\d,]+))?, V2 = the lesser of: \(i\) \$([\d,]+); \(ii\) (?:\$([\d,]+) \+ \()?([0-9.]+) × \(A – \$([\d,]+)\)\)?'
    normalized=re.sub(r'Where A > \$([\d,]+),',r'Where $\1 < A,',segment[1])
    raw_tiers=re.findall(pat,normalized)
    if len(raw_tiers)!=5:raise ValueError('Ontario health premium schedule')
    tiers=[];last=zero;previous_cap=0
    for lo,hi,cap,base,rate,again in raw_tiers:
        lo=int(payroll_num(lo));hi=int(payroll_num(hi)) if hi else None;cap=int(payroll_num(cap));base=int(payroll_num(base or '0'));rate=payroll_num(rate)
        if lo!=last or lo!=int(payroll_num(again)) or base!=previous_cap or not base<cap or not 0<rate<1 or (hi is not None and (hi<=lo or base+Decimal(hi-lo)*rate<cap)):raise ValueError('Ontario premium reconciliation')
        tiers.append((lo,hi,cap,base,rate));last=hi;previous_cap=cap
    if last is not None:raise ValueError('Ontario premium open end missing')
    result=[]
    for year,(full,extra) in sorted(groups.items()):
        for r in full:
            region='FED' if r[0]=='Federal' else r[0]
            if region=='Outside Canada':continue
            values={}
            if r[1] not in ('BPAF','BPAMB','BPAYT','–','-'):
                values['bpa']=int(payroll_num(r[1].rstrip('*')))
            if year==edition and region in ('FED','MB','YT'):values.update(mb if region=='MB' else fed)
            if region=='ON':
                values.update(reduction=int(payroll_num(r[6])),surtax_start_1=int(payroll_num(extra[0][0])),surtax_rate_1=payroll_num(extra[0][1]),surtax_start_2=int(payroll_num(extra[1][0])),surtax_rate_2=payroll_num(extra[1][1]))
                if year==edition:
                    values['premium_zero_until']=zero
                    for i,(lo,hi,cap,base,rate) in enumerate(tiers,1):
                        for name,v in [('lo',lo),('cap',cap),('base',base),('rate',rate)]:values['premium_'+str(i)+'_'+name]=v
                        if hi is not None:values['premium_'+str(i)+'_hi']=hi
            if region=='QC':values['federal_abatement']=payroll_num(r[9])
            if region in ('NB','NL'):values['index_rate']=payroll_num(r[2])
            if region=='FED':values['employment_amount']=int(payroll_num(r[5]))
            if r[6] and region not in ('ON','YT'):values['reduction_reference']=int(payroll_num(r[6]))
            values.update(revisions.get((year,region),{}))
            result.append({'year':year,'region':region,'kind':'personal-credit-parameters','edition_year':edition,'parameters':{k:str(v) for k,v in values.items()},'source':source,'scope':PERSONAL_CREDIT_SCOPE,'production_eligible':False})
    return result

KIND='personal-credit-parameters'
EDITIONS={'CRA-PERSONAL-CREDITS':(2027,CRA_BRACKET_URL),'CRA-PERSONAL-CREDITS-2026':(2026,PERSONAL_CREDIT_ARCHIVE_2026)}
REGIONS=set('FED AB BC MB NB NL NS NT NU ON PE QC SK YT'.split())

def update(old, documents, years):
    if old.get('schema')!=1 or old.get('production_eligible') is not False or old.get('complete') is not False or 'actual_tax_CAD' not in old or old['actual_tax_CAD'] is not None:
        raise ValueError('reviewed reference scope')
    if years!=[2026,2027]:
        raise ValueError('unreviewed personal credit edition: annual revision and archive evidence required')
    if set(documents)!=set(EDITIONS) or set(old['sourceKinds'][KIND])!=set(EDITIONS):
        raise ValueError('personal credit source coverage')
    rows=[];sources=dict(old['sources'])
    for key,(edition,url) in sorted(EDITIONS.items(),key=lambda x:x[1][0]):
        raw,checked=documents[key]
        t=dt.datetime.fromisoformat(checked)
        if sources[key]['url']!=url or t.tzinfo is None or t>dt.datetime.now(dt.timezone.utc)+dt.timedelta(minutes=5) or t<dt.datetime.fromisoformat(sources[key]['checked']):
            raise ValueError('personal credit observation identity')
        parsed=parse_personal_credits(raw,url)
        expected={(y,edition,r) for y in (edition-1,edition) for r in REGIONS}
        if len(parsed)!=len(expected) or {(r['year'],r['edition_year'],r['region']) for r in parsed}!=expected:
            raise ValueError('personal credit edition coverage')
        rows.extend(parsed)
        sources[key]={'url':url,'status':'ok','checked':checked,'sha256':transport.sha(raw)}
    out=dict(old);out['sources']=sources;out['rows']=[]
    inserted=False
    for r in old['rows']:
        if r['kind']==KIND:
            if not inserted:out['rows'].extend(rows);inserted=True
        else:out['rows'].append(r)
    if not inserted:raise ValueError('prior credit scope missing')
    return out

def refresh(path,years,fetch=transport.download):
    # Explicit reviewed edition contract; do not claim unknown future rules.
    if years!=[2026,2027]:raise ValueError('unreviewed personal credit edition: annual revision and archive evidence required')
    old=path.read_bytes()
    documents={}
    for key,(_,url) in EDITIONS.items():
        raw=fetch(url);documents[key]=(raw,dt.datetime.now(dt.timezone.utc).isoformat())
    out=update(json.loads(old),documents,years)
    data=(json.dumps(out,ensure_ascii=False,separators=(',',':'))+'\n').encode('utf8')
    fd,tmp=tempfile.mkstemp(prefix=path.name+'.',suffix='.tmp',dir=path.parent)
    try:
        with os.fdopen(fd,'wb') as f:f.write(data);f.flush();os.fsync(f.fileno())
        if path.read_bytes()!=old:raise ValueError('concurrent reference change')
        os.replace(tmp,path)
        if path.read_bytes()!=data:raise ValueError('reference readback')
    finally:
        if os.path.exists(tmp):os.unlink(tmp)
    for key in EDITIONS:
        print(key,sum(r['kind']==KIND and r['source']==EDITIONS[key][1] for r in out['rows']),out['sources'][key]['sha256'],flush=True)
    return out

if __name__=='__main__':
    manifest=json.loads((transport.DATA/'manifest.json').read_bytes())
    if manifest.get('errors'):raise ValueError('incomplete source manifest')
    refresh(transport.ROOT/'planner-api'/'personal-reviewed-reference.json',manifest['sources']['CRA-PROGRESSIVE']['activeYears'])
