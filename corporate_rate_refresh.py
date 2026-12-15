"""Corporate official rate observation refresh, not taxpayer eligibility. Port of local Account Cost API. Dates remain evidence, not forecast."""
import datetime as dt
import json,os,re,tempfile,concurrent.futures
from urllib.error import HTTPError
from urllib.parse import urlsplit
from decimal import Decimal
import refresh_catalogues as transport

CORP_RATE_URL='https://www.canada.ca/en/revenue-agency/services/tax/businesses/topics/corporations/corporation-tax-rates.html'
AB_CORP_URL='https://www.alberta.ca/about-tax-levy-rates-prescribed-interest-rates'
QC_CORP_URL='https://www.revenuquebec.ca/en/press-room/tax-news/details/2026-05-04/increase-in-the-small-business-deduction-rate/'
NL_CORP_URL='https://www.canada.ca/en/revenue-agency/services/tax/businesses/topics/corporations/provincial-territorial-corporation-tax/newfoundland-labrador-provincial-corporation-tax.html'
FED_LIMIT_URL='https://www.canada.ca/en/revenue-agency/services/forms-publications/publications/t4012/t2-corporation-income-tax-guide-chapter-4-page-4-t2-return.html'

def legal_one(items):
    if len(items)!=1:raise ValueError('legal source identity')
    return items[0]

def legal_rate(v):
    if not re.fullmatch(r'\d{1,2}(?:\.\d{1,6})?%?',v):raise ValueError('legal rate schema')
    n=Decimal(v.rstrip('%'))/100
    if not 0<=n<1:raise ValueError('legal rate bounds')
    return str(n)

def parse_corp_rates(raw,year):
    tables=transport.tables(raw);t=transport.text(raw.decode('utf-8-sig'))
    general=legal_one(re.findall(r'After the general tax reduction\s*, the net tax rate is (\d+(?:\.\d+)?%)',t))
    small=legal_one(re.findall(r'For Canadian-controlled private corporations claiming the small business deduction\s*, the net tax rate is (\d+(?:\.\d+)?%)',t))
    on=legal_one([r for _,rs in tables if rs and rs[0]==['Province or territory','Lower rate','Higher rate','Business limit'] for r in rs if r and r[0]=='Ontario'])
    if len(on)!=4 or not re.fullmatch(r'\d+(?:\.\d+)?% Footnote \d+',on[1]) or not re.fullmatch(r'\$[\d,]+',on[3]):raise ValueError('Ontario rate structure')
    new,fn=on[1].split()[0],on[1].split()[-1]
    m=legal_one(re.findall(r'Footnote '+re.escape(fn)+r' Reduced from (\d+(?:\.\d+)?%), effective ([A-Za-z]+ \d{1,2}, \d{4})',t))
    before=legal_rate(m[0]);effective=dt.datetime.strptime(m[1],'%B %d, %Y').date().isoformat()
    limit=int(on[3].replace('$','').replace(',',''))
    if not 0<limit<=10000000:raise ValueError('business limit')
    return [{'year':year,'region':'ON','kind':'corporate-rates','federal_general':legal_rate(general),'federal_small':legal_rate(small),'ontario_general':legal_rate(on[2]),'ontario_small':legal_rate(new),'ontario_small_previous':before,'ontario_small_effective':effective,'business_limit_CAD':limit,'source':CORP_RATE_URL,'scope':'published-active-business-rate-reference-not-eligibility'}]

def regional_corp_row(year,region,small,general,limit,url,**extra):
    if not isinstance(limit,int) or not 0<limit<=10000000:raise ValueError('regional business limit')
    return {'year':year,'region':region,'kind':'corporate-regional-rates','small':small,'general':general,'business_limit_CAD':limit,'source':url,'scope':'published-active-business-rate-reference-not-eligibility',**extra}

def parse_regional_corp_rates(raw,year):
    tables=transport.tables(raw);t=transport.text(raw.decode('utf-8-sig'))
    names={'British Columbia':'BC','Manitoba':'MB','New Brunswick':'NB','Newfoundland and Labrador':'NL','Northwest Territories':'NT','Nova Scotia':'NS','Nunavut':'NU','Ontario':'ON','Prince Edward Island':'PE','Saskatchewan':'SK','Yukon':'YT'}
    general=legal_rate(legal_one(re.findall(r'After the general tax reduction\s*, the net tax rate is (\d+(?:\.\d+)?%)',t)))
    small=legal_rate(legal_one(re.findall(r'For Canadian-controlled private corporations claiming the small business deduction\s*, the net tax rate is (\d+(?:\.\d+)?%)',t)))
    rs=legal_one([rs for _,rs in tables if rs and rs[0]==['Province or territory','Lower rate','Higher rate','Business limit']])
    seen=set();out=[]
    def number(cell,cash=False):
        m=re.fullmatch(r'(\$[\d,]+|nil|\d+(?:\.\d+)?%)(?: Footnote (\d+))?',cell)
        if not m:raise ValueError('regional rate cell')
        def convert(v):
            if cash:
                if not re.fullmatch(r'\$[\d,]+',v):raise ValueError('regional cash cell')
                return int(v[1:].replace(',',''))
            return '0' if v=='nil' else legal_rate(v)
        val=convert(m[1]);prev=effective=None
        if m[2]:
            a=legal_one(re.findall(r'Footnote '+m[2]+r' (?:Reduced|Increased) from (\$[\d,]+|\d+(?:\.\d+)?%), effective ([A-Za-z]+ \d{1,2}, \d{4})',t))
            prev=convert(a[0]);effective=dt.datetime.strptime(a[1],'%B %d, %Y').date().isoformat()
        return val,prev,effective
    for row in rs[1:]:
        if len(row)!=4 or row[0] not in names or row[0] in seen:raise ValueError('regional corporation identity')
        seen.add(row[0]);v,p,d=number(row[1]);g,gp,gd=number(row[2]);l,lp,ld=number(row[3],True)
        out.append(regional_corp_row(year,names[row[0]],v,g,l,CORP_RATE_URL,small_previous=p,small_effective=d,general_previous=gp,general_effective=gd,limit_previous=lp,limit_effective=ld,federal_small=small,federal_general=general))
    if seen!=set(names):raise ValueError('regional corporation coverage')
    return out

def parse_ab_corp_rates(raw,year):
    tables=transport.tables(raw);rs=legal_one([rs for _,rs in tables if rs and rs[0][:3]==['Effective dates','General corporate tax rate','Small business rate'] and 'Annual business limit' in ' '.join(rs[0])])
    row=legal_one([r for r in rs if r and r[0].startswith('Current (effective ')])
    date=dt.datetime.strptime(row[0][len('Current (effective '):-1],'%B %d, %Y').date().isoformat()
    if len(row)!=7 or not re.fullmatch(r'\$[\d,]+',row[5]):raise ValueError('Alberta rate schema')
    return [regional_corp_row(year,'AB',legal_rate(row[2]),legal_rate(row[1]),int(row[5][1:].replace(',','')),AB_CORP_URL,small_effective=date,general_effective=date)]

def parse_qc_corp_rates(raw,year):
    t=transport.text(raw.decode('utf-8-sig'))
    g=legal_one(re.findall(r'reduction in the (\d+(?:\.\d+)?%) general income tax rate',t))
    lim=legal_one(re.findall(r'applies to the first \$([\d,]+) of annual income',t))
    d=legal_one(re.findall(r'For taxation years beginning after ([A-Za-z]+ \d{1,2}, \d{4}), the SBD rate will be increased from \d+(?:\.\d+)?% to \d+(?:\.\d+)?%',t))
    a=legal_one(re.findall(r'minimum tax rate applicable to eligible income will be reduced from (\d+(?:\.\d+)?%) to (\d+(?:\.\d+)?%)',t))
    date=(dt.datetime.strptime(d,'%B %d, %Y').date()+dt.timedelta(days=1)).isoformat()
    return [regional_corp_row(year,'QC',legal_rate(a[1]),legal_rate(g),int(lim.replace(',','')),QC_CORP_URL,small_previous=legal_rate(a[0]),small_effective=date,small_effective_on_year_start=True)]

def parse_nl_corp_schedule(raw,year):
    t=transport.text(raw.decode('utf-8-sig'))
    x=legal_one(re.findall(r'The lower rate of Newfoundland and Labrador income tax is\s*:\s*(.*?) If the rate changes during the tax year',t))
    a=[{'effective':dt.datetime.strptime(d,'%B %d, %Y').date().isoformat(),'rate':legal_rate(v)} for v,d in re.findall(r'(\d+(?:\.\d+)?%),? effective ([A-Za-z]+ \d{1,2}, \d{4})',x)]
    if len(a)<2 or a!=sorted(a,key=lambda r:r['effective']) or len({r['effective'] for r in a})!=len(a):raise ValueError('NL dated rate sequence')
    return [{'year':year,'region':'NL','kind':'corporate-small-schedule','schedule':a,'source':NL_CORP_URL,'scope':'published-active-business-rate-reference-not-eligibility'}]

def parse_federal_business_limit(raw,year):
    t=transport.text(raw.decode('utf-8-sig'))
    n=int(legal_one(re.findall(r'maximum allowable business limit for a corporation that is not associated with any other corporation is \$([\d,]+)',t)).replace(',',''))
    if not 0<n<=10000000:raise ValueError('federal business limit')
    return [{'year':year,'region':'FED','kind':'corporate-business-limit','business_limit_CAD':n,'source':FED_LIMIT_URL,'scope':'published-active-business-rate-reference-not-eligibility'}]

KINDS={'corporate-rates','corporate-regional-rates','corporate-business-limit','corporate-small-schedule'}
PARSERS={
 'CRA-CORP-RATES':(CORP_RATE_URL,parse_corp_rates),
 'CRA-CORP-REGIONAL':(CORP_RATE_URL,parse_regional_corp_rates),
 'AB-CORP-RATES':(AB_CORP_URL,parse_ab_corp_rates),
 'QC-CORP-RATES':(QC_CORP_URL,parse_qc_corp_rates),
 'NL-CORP-SCHEDULE':(NL_CORP_URL,parse_nl_corp_schedule),
 'CRA-BUSINESS-LIMIT':(FED_LIMIT_URL,parse_federal_business_limit),
}
REGIONS=set('AB BC MB NB NL NS NT NU ON PE QC SK YT'.split())

def fetch_official(url):
    if url not in {u for u,_ in PARSERS.values()}:raise ValueError('unapproved corporate URL')
    # Limit host extension to this exact, reviewed public endpoint set.
    transport.HOSTS=transport.HOSTS|{'www.alberta.ca','www.revenuquebec.ca'}
    return transport.download(url)

def update(old, documents):
    if old.get('schema')!=1 or old.get('production_eligible') is not False or old.get('complete') is not False or 'actual_tax_CAD' not in old or old['actual_tax_CAD'] is not None:
        raise ValueError('corporate reference scope')
    if set(documents)!={u for u,_ in PARSERS.values()}:raise ValueError('corporate source coverage')
    out=dict(old);out.pop('refreshAttempt',None);sources=dict(old['sources']);rows=[];years=set()
    for key,(url,parse) in PARSERS.items():
        raw,checked=documents[url]
        t=dt.datetime.fromisoformat(checked)
        if sources[key]['url']!=url or t.tzinfo is None or t>dt.datetime.now(dt.timezone.utc)+dt.timedelta(minutes=5) or t<dt.datetime.fromisoformat(sources[key]['checked']):
            raise ValueError('corporate source observation identity')
        y=t.astimezone(dt.timezone.utc).year;years.add(y)
        parsed=parse(raw,y)
        if not parsed or any(r['year']!=y or r['source']!=url or r['kind'] not in KINDS for r in parsed):raise ValueError('corporate observation scope')
        rows.extend(parsed)
        sources[key]={'url':url,'status':'ok','checked':checked,'sha256':transport.sha(raw)}
    expected={('corporate-regional-rates',r) for r in REGIONS}|{('corporate-rates','ON'),('corporate-business-limit','FED'),('corporate-small-schedule','NL')}
    if len(years)!=1 or len(rows)!=16 or {(r['kind'],r['region']) for r in rows}!=expected:raise ValueError('corporate observation coverage')
    # The year is when the document was observed, NOT a tax-year entitlement.
    # Preserve original effective dates and all unrelated reviewed source hashes.
    # Older observation snapshots remain in immutable Git history.
    before=[r for r in old['rows'] if r['kind'] in KINDS]
    if len(before)!=16 or {(r['kind'],r['region']) for r in before}!=expected:raise ValueError('corporate prior coverage')
    by={(r['kind'],r['region']):r for r in rows}
    # Retain date identities and refuse an undated changed rate/limit. A new
    # observation year alone is never evidence of a new effective tax rule.
    prior_schedule=next(r['schedule'] for r in before if r['kind']=='corporate-small-schedule')
    new_schedule=by['corporate-small-schedule','NL']['schedule']
    if not {x['effective'] for x in prior_schedule}.issubset({x['effective'] for x in new_schedule}):
        raise ValueError('corporate schedule history removed')
    for previous in before:
        current=by[previous['kind'],previous['region']]
        # Federal undated rates and the federal business limit cannot be
        # safely assigned a change date solely from the retrieval timestamp.
        for field in ('federal_small','federal_general','business_limit_CAD'):
            if field=='business_limit_CAD' and previous['kind']!='corporate-business-limit':continue
            if field in previous and current.get(field)!=previous[field]:
                raise ValueError('corporate undated federal change requires effective date evidence')
        if previous['kind']!='corporate-regional-rates':continue
        for field,prefix in [('small','small'),('general','general'),('business_limit_CAD','limit')]:
            effective=prefix+'_effective';prior=prefix+'_previous'
            if previous.get(effective) and not current.get(effective):
                raise ValueError('corporate effective date history removed')
            if current.get(field)!=previous.get(field):
                if not current.get(effective) or current.get(effective)==previous.get(effective) or current.get(prior)!=previous.get(field):
                    raise ValueError('corporate changed rate requires dated transition evidence')
    out['rows']=[by[r['kind'],r['region']] if r['kind'] in KINDS else r for r in old['rows']]
    out['sources']=sources
    return out

def refresh(path,fetch=fetch_official,*,allow_retention=False):
    old=path.read_bytes()
    urls=list(dict.fromkeys(u for u,_ in PARSERS.values()))
    def read(url):
        try:
            raw=fetch(url)
            return url,(raw,dt.datetime.now(dt.timezone.utc).isoformat()),None
        except HTTPError as exc:
            robots='https://'+urlsplit(url).hostname+'/robots.txt'
            stage='document' if exc.url==url else 'robots' if exc.url==robots else None
            if not allow_retention or exc.code!=403 or stage is None:raise
            return url,None,stage
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        results=list(pool.map(read,urls))
    failures=sorted([{'sourceKey':k,'stage':stage,'httpStatus':403} for url,_,stage in results if stage for k,(u,_) in PARSERS.items() if u==url],key=lambda x:x['sourceKey'])
    before=json.loads(old)
    if failures:
        # Keep the whole corporate observation group coherent, even across year
        # rollover. No source hash, checked date, value or legal status is advanced.
        if before.get('schema')!=1 or before.get('production_eligible') is not False or before.get('complete') is not False or before.get('actual_tax_CAD','missing') is not None:
            raise ValueError('corporate retained scope')
        if any(before['sources'][k]['url']!=u for k,(u,_) in PARSERS.items()):
            raise ValueError('corporate retained source identity')
        out=dict(before)
        out['refreshAttempt']={'status':'retained-last-verified','reason':'corporate-http-403','attemptedUtc':dt.datetime.now(dt.timezone.utc).isoformat(),'failures':failures}
        for f in failures:
            print('::warning title=Corporate source not refreshed::'+f['sourceKey']+' '+f['stage']+' HTTP 403; previous corporate reference retained, not a current refresh',flush=True)
    else:
        out=update(before,{url:doc for url,doc,_ in results})
    data=(json.dumps(out,ensure_ascii=False,separators=(',',':'))+'\n').encode('utf8')
    fd,tmp=tempfile.mkstemp(prefix=path.name+'.',suffix='.tmp',dir=path.parent)
    try:
        with os.fdopen(fd,'wb') as f:f.write(data);f.flush();os.fsync(f.fileno())
        if path.read_bytes()!=old:raise ValueError('concurrent reference change')
        os.replace(tmp,path)
        if path.read_bytes()!=data:raise ValueError('reference readback')
    finally:
        if os.path.exists(tmp):os.unlink(tmp)
    if not failures:
        for key in PARSERS:print(key,out['sources'][key]['sha256'],flush=True)
    return out

if __name__=='__main__':
    refresh(transport.ROOT/'planner-api'/'corporate-reviewed-reference.json',allow_retention=os.environ.get('GITHUB_ACTIONS')=='true')
