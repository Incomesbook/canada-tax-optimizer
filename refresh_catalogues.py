"""Refresh public government classification data; no private/account data."""
import csv,io,json,re,html,hashlib,datetime,pathlib,urllib.request,urllib.parse,urllib.robotparser,concurrent.futures
from html.parser import HTMLParser
ROOT=pathlib.Path(__file__).resolve().parent
DATA=ROOT/'catalogues'
UA='CanadaPublicClassificationFeed/1.0'
HOSTS={'www.statcan.gc.ca','www23.statcan.gc.ca','www.canada.ca','ised-isde.canada.ca','www.quebec.ca','www.gleif.org'}
class Guard(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*a,**k):raise ValueError('unexpected redirect')
def get(u):
    q=urllib.parse.urlsplit(u)
    if q.scheme!='https' or q.hostname not in HOSTS:raise ValueError('unapproved URL')
    with urllib.request.build_opener(Guard()).open(urllib.request.Request(u,headers={'User-Agent':UA,'Accept':'text/html,text/csv,*/*;q=0.1'}),timeout=30) as r:b=r.read(20000001)
    if not b or len(b)>20000000:raise ValueError('size')
    return b
def download(u):
    q=urllib.parse.urlsplit(u);p=urllib.robotparser.RobotFileParser()
    p.parse(get('https://'+q.hostname+'/robots.txt').decode('utf-8-sig').splitlines())
    if not p.can_fetch(UA,u):raise ValueError('robots denied')
    return get(u)
def sha(b):return hashlib.sha256(b).hexdigest()
def text(s):return ' '.join(html.unescape(re.sub(r'<[^>]*>',' ',s)).split())
def links(b,u):
    return [(urllib.parse.urljoin(u,html.unescape(a)),text(t)) for a,t in re.findall(r'<a\b[^>]*\bhref=["\']([^"\']+)["\'][^>]*>(.*?)</a>',b.decode('utf-8-sig'),re.I|re.S)]
def csvrows(b):return list(csv.DictReader(io.StringIO(b.decode('utf-8-sig'),newline='')))
def field(r,*ks):
    for k in ks:
        if k in r:return (r[k] or '').strip()
    raise ValueError('missing column '+str(ks))
def tables(b):
    for t in re.findall(r'<table\b[^>]*>.*?</table>',b.decode('utf-8-sig'),re.I|re.S):
        cap=re.search(r'<caption\b[^>]*>(.*?)</caption>',t,re.I|re.S)
        rr=[[text(c) for c in re.findall(r'<t[dh]\b[^>]*>(.*?)</t[dh]>',r,re.I|re.S)] for r in re.findall(r'<tr\b[^>]*>(.*?)</tr>',t,re.I|re.S)]
        if rr:yield text(cap[1]) if cap else '',rr
def put(name,obj):
    p=DATA/name;p.parent.mkdir(parents=True,exist_ok=True)
    b=(json.dumps(obj,ensure_ascii=False,separators=(',',':'))+'\n').encode()
    t=p.with_suffix('.tmp');t.write_bytes(b);t.replace(p)
    return {'path':'catalogues/'+name,'sha256':sha(b),'bytes':len(b)}
def discover(kind):
    idx='https://www.statcan.gc.ca/en/concepts/'+('occupation' if kind=='NOC' else 'industry')
    pat=r'^NOC (\d{4}) Version (\d+\.\d+)$' if kind=='NOC' else r'^NAICS Canada (\d{4}) Version (\d+\.\d+)$'
    candidates=[(int(m[1]),tuple(map(int,m[2].split('.'))),u) for u,t in links(download(idx),idx) if (m:=re.fullmatch(pat,t))]
    if not candidates:raise ValueError('no release index match')
    y,v,page=max(candidates);return str(y)+'-v'+'.'.join(map(str,v)),page
def stat(kind):
    version,page=discover(kind)
    aa=links(download(page),page)
    def one(pat):
        a=set(u for u,t in aa if u.lower().endswith('.csv') and re.search(pat,t,re.I) and 'variant' not in t.lower())
        if len(a)!=1:raise ValueError('ambiguous file '+repr(a))
        return a.pop()
    su=one('classification structure');eu=one(r'\bElements\b')
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as ex:sb,eb=ex.map(download,[su,eu])
    nodes=[];keys=set()
    for r in csvrows(sb):
        l=int(field(r,'Level','Level/Niveau'));c=field(r,'Code');p=field(r,'Parent');h=field(r,'Hierarchical structure');t=field(r,'Class title');d=field(r,'Class definition')
        if l not in range(1,6) or not c or not t or not d or (l,c) in keys or (l==1 and p):raise ValueError('bad node')
        keys.add((l,c));nodes.append([l,h,c,p,t,d])
    if any(n[0]>1 and (n[0]-1,n[3]) not in keys for n in nodes):raise ValueError('orphan')
    counts=[sum(n[0]==i for n in nodes) for i in range(1,6)]
    if min(counts)<1 or counts[-1]<400:raise ValueError('coverage')
    if kind=='NAICS' and version=='2022-v1.0' and counts!=[20,99,323,694,923]:raise ValueError('NAICS coverage')
    elements=[];repaired=0;titles={(n[0],n[2]):n[4] for n in nodes}
    for r in csvrows(eb):
        l=int(field(r,'Level'));c=field(r,'Code')
        if (l,c) not in keys:
            # NOC 2026 official CSV has a tail with omitted row-order field
            # and trailing empty field. Accept only exact independently matched title.
            if kind!='NOC' or 'Row Order' not in r or not field(r,'Row Order').isdigit() or field(r,'Element Description English') or not (k:=(int(field(r,'Row Order')),field(r,'Level'))) in keys or titles[k]!=c:raise ValueError('unverified malformed element '+c)
            elements.append([*k,field(r,'Class title'),field(r,'Element Type Label English')]);repaired+=1
        else:
            if field(r,'Class title')!=titles[(l,c)]:
                aliases={'313220':('Narrow fabric mills and schiffli machine embroidery','Narrow fabric mills and Schiffli machine embroidery'),'622310':('Specialty (except psychiatric and substance use) hospitals','Specialty hospitals (except psychiatric and substance use)')}
                if kind!='NAICS' or aliases.get(c)!=(field(r,'Class title'),titles[(l,c)]):raise ValueError('element title mismatch '+c)
            elements.append([l,c,field(r,'Element Type Label','Element Type Label English'),field(r,'Element Description','Element Description English')])
    if len(elements)<1000:raise ValueError('element coverage')
    prefix=kind.lower()+'/'+version
    old=DATA/(prefix+'/structure.json')
    if old.exists() and not {(n[0],n[2]) for n in json.loads(old.read_text(encoding='utf-8'))['nodes']}.issubset(keys):raise ValueError('code removed; review')
    meta={'kind':kind,'version':version,'source':page,'structureSource':su,'elementsSource':eu,'structureSourceSha256':sha(sb),'elementsSourceSha256':sha(eb),'count':len(nodes),'levels':counts,'elementCount':len(elements),'sourceShiftedRowsNormalized':repaired,'attribution':'Source: Statistics Canada. Adapted from official CSVs.','licence':'https://www.statcan.gc.ca/en/terms-conditions/open-licence'}
    return {**meta,'structure':put(prefix+'/structure.json',{**meta,'nodes':nodes}),'elements':put(prefix+'/elements.json',{'kind':kind,'version':version,'elements':elements})}
CRA='https://www.canada.ca/en/revenue-agency/'
URLS={'NUANS':'https://ised-isde.canada.ca/site/nuans-corporate-name-trademark-reports/en/report-codes','T3':CRA+'services/tax/trust-administrators/types-trusts.html','T1':CRA+'services/tax/individuals/topics/about-your-tax-return/tax-return/completing-a-tax-return/personal-income/types-income.html','RC4018':CRA+'services/forms-publications/publications/rc4018/chapter-1.html'}
URLS.update({'T4':CRA+'services/forms-publications/publications/rc4120/employers-guide-filing-t4-slip-summary.html','T5013':CRA+'services/forms-publications/publications/t4068/guide-partnership-information-return-t5013-forms.html','T2':CRA+'services/forms-publications/publications/t4012/t2-corporation-income-tax-guide-chapter-1-page-1-t2-return.html','CRS':CRA+'services/tax/international-non-residents/enhanced-financial-account-information-reporting/reporting-sharing-financial-account-information-other-jurisdictions/guidance-on-common-reporting-standard-part-income-tax-act.html'})
def tax(k, raw=None):
    u=URLS[k];b=download(u) if raw is None else raw;s=b.decode('utf-8-sig');out=[]
    def row(ns,c,t,**kw):out.append({'namespace':ns,'code':c,'title':t,'source':u,**kw})
    if k=='NUANS':
        names=dict(zip(['Alberta','British Columbia','Manitoba','New Brunswick','Newfoundland and Labrador','Northwest Territories','Nova Scotia','Nunavut','Ontario','Prince Edward Island','Quebec','Saskatchewan','Yukon','Federal','OSFI'],['AB','BC','MB','NB','NL','NT','NS','NU','ON','PE','QC','SK','YT','FED','OSFI']))
        for cap,rr in tables(b):
            if (not cap.lower().endswith('type codes') and cap!='Alberta corporate company codes') or re.search('prefix|suffix',cap,re.I):continue
            region=next((v for n,v in names.items() if cap.startswith(n+' ')),None)
            if not region:continue
            if rr[0]!=['Nuans reports and pre-searches','Descriptions']:raise ValueError('NUANS header')
            for r in rr[1:]:
                if len(r)!=2 or not all(r):raise ValueError('NUANS row')
                row('NUANS:'+region,r[0],r[1],jurisdiction=region,table=cap,scope='registration-report-code')
        if len(out)<340 or {r['jurisdiction'] for r in out}!=set(names.values()):raise ValueError('NUANS coverage')
    elif k=='T3':
        h=re.search(r'<h2\b[^>]*>\s*Code number for the type of trust\s*</h2>',s,re.I)
        if not h:raise ValueError('T3 heading')
        tail=s[h.end():];end=re.search(r'<h2\b',tail,re.I)
        if not end:raise ValueError('T3 bounds')
        for li in re.findall(r'<li\b[^>]*>(.*?)</li>',tail[:end.start()],re.I|re.S):
            m=re.fullmatch(r'code (\d{3})\s*,\s*(.+)',text(li),re.I)
            if not m:raise ValueError('T3 row')
            row('CRA:T3',m[1],m[2])
        if len(out)<48:raise ValueError('T3 coverage')
    elif k=='T1':
        for _,rr in tables(b):
            if 'Line number' not in rr[0]:continue
            for r in rr[1:]:
                if len(r)<2:raise ValueError('T1 row')
                codes=re.findall(r'\b\d{5}\b',r[0])
                if ' to ' in r[0]:
                    if codes!=['13499','14300']:raise ValueError('new range: review')
                    detail=next(v for v,t in links(b,u) if t=='Self-employment income')
                    db=download(detail);proof=CRA+'programs/about-canada-revenue-agency-cra/income-statistics-gst-hst-statistics/individual-statistics-tax-filing-method-istfm/individual-statistics-tax-filing-method-istfm-2025-edition-2022-tax-year.html'
                    plain=text(db.decode('utf-8-sig'))+' '+text(download(proof).decode('utf-8-sig'))
                    for code,label in [('13499','Gross business income'),('13500','Net business income'),('13699','Gross professional income'),('13700','Net professional income'),('13899','Gross commission income'),('13900','Net commission income'),('14099','Gross farming income'),('14100','Net farming income'),('14299','Gross fishing income'),('14300','Net fishing income')]:
                        if code not in plain:raise ValueError('missing detail '+code)
                        row('CRA:T1',code,label,detailSource=detail,codeEvidence=proof,aggregation='gross or net; never sum both')
                else:
                    if not codes:raise ValueError('T1 unparsed code '+r[0])
                    for code in codes:row('CRA:T1',code,r[1],sourceCodeCell=r[0])
        emp=next(v for v,t in links(b,u) if t=='Employment income')
        sub=[(v,t) for v,t in links(download(emp),emp) if t=='line 10120']
        if len(sub)!=1:raise ValueError('commission link')
        row('CRA:T1','10120','Commissions included in line 10100',detailSource=sub[0][0],aggregation='subset of 10100')
        if len(out)<38:raise ValueError('T1 coverage')
    elif k in ('T4','T2','CRS','T5013'):
        headings=[text(x) for x in re.findall(r'<h[1-6]\b[^>]*>(.*?)</h[1-6]>',s,re.I|re.S)]
        items=[text(x) for x in re.findall(r'<li\b[^>]*>(.*?)</li>',s,re.I|re.S)]
        if k=='T4':
            a=s.index('Enter the appropriate code in box');z=s.index('How to fill out amounts',a);part=s[a:z]
            for v in re.findall(r'<(?:p|li|h[1-6])\b[^>]*>(.*?)</(?:p|li|h[1-6])>',part,re.I|re.S):
                if m:=re.fullmatch(r'(\d{2})\s*[–-]\s*(.+)',text(v)):row('CRA:T4:29',m[1],m[2])
            expected=set(map(str,range(11,18)))
            if not expected.issubset({r['code'] for r in out}):raise ValueError('T4 coverage')
        elif k=='T2':
            start=next(i for i,h in enumerate(headings) if re.fullmatch(r'Line 040',h,re.I))
            for h in headings[start+1:]:
                if re.match(r'^Line 043',h):break
                if m:=re.fullmatch(r'Box (\d+)\s*[–-]\s*(.+)',h):row('CRA:T2:040',m[1],m[2])
            if not set('12345').issubset({r['code'] for r in out}):raise ValueError('T2 coverage')
        elif k=='CRS':
            for item in items:
                if m:=re.fullmatch(r'(CRS\d{3})\s*=\s*(.+)',item):
                    row('CRA:CRS',m[1],m[2],scope='transitional-reporting-only' if m[1]=='CRS800' else 'controlling-person-reporting')
            if not {'CRS'+str(i) for i in range(800,814)}.issubset({r['code'] for r in out}):raise ValueError('CRS coverage')
        else:
            plain=text(re.sub(r'<(script|style)\b[^>]*>.*?</\1\s*>',' ',s,flags=re.I|re.S))
            for ns,begin,end,expected in [('CRA:T5013:002','Box 002 – Partner code','Box 003 – Country code',set('0123456')),('CRA:T5013:004','Box 004 – Recipient type','If you entered code',set('134'))]:
                a=plain.index(begin);z=plain.index(end,a+len(begin));part=plain[a:z]
                for m in re.finditer(r'(?<![\w.])(\d) for (.+?)(?=\s\d for |$)',part):row(ns,m[1],m[2])
                if not expected.issubset({r['code'] for r in out if r['namespace']==ns}):raise ValueError(ns+' coverage')
    else:
        for _,rr in tables(b):
            ns={'Residency Type':'CRA:RC4018','Residency status':'CRA:T1:17700'}.get(rr[0][0])
            if not ns:continue
            for r in rr[1:]:
                if len(r)>=2 and re.fullmatch(r'\d+',r[0]):row(ns,r[0],r[1],description=' '.join(r[2:]))
        if {r['code'] for r in out if r['namespace']=='CRA:RC4018'}!=set('1234567') or {r['code'] for r in out if r['namespace']=='CRA:T1:17700'}!=set('12345'):raise ValueError('residency coverage')
    keys=[(r['namespace'],r['code'],r.get('table','')) for r in out]
    if len(keys)!=len(set(keys)):raise ValueError('duplicate')
    old=DATA/(k.lower()+'.json')
    if old.exists() and not {(r['namespace'],r['code']) for r in json.loads(old.read_text(encoding='utf-8'))['rows']}.issubset({(r['namespace'],r['code']) for r in out}):raise ValueError('removed code; review')
    return {'kind':k,'count':len(out),'source':u,'sourceSha256':sha(b),'data':put(k.lower()+'.json',{'kind':k,'source':u,'rows':out})}
def main():
    DATA.mkdir(exist_ok=True);p=DATA/'manifest.json';old=json.loads(p.read_text(encoding='utf-8')) if p.exists() else {'sources':{}}
    out=dict(old['sources']);errors={};jobs={k:stat for k in ('NOC','NAICS')}|{k:tax for k in URLS}
    # Share the exact guide bytes across the slip and financial-return processors.
    # Scoped to this refresh only. Never reuse a previous run's guide.
    t4068 = None
    def partnership(k):
        nonlocal t4068
        t4068 = download(URLS[k])
        return tax(k, raw=t4068)
    jobs['T5013'] = partnership
    from employment_sources import employment,correspondence
    jobs.update({'EMPLOYMENT':employment,'NOC-CROSSWALK':correspondence})
    from legal_code_sources import quebec,elf,oor
    jobs.update({'REQ-QC':quebec,'ELF':elf})
    from cra_code_sources import gifi,efile,geography,pe_fields,progressive
    jobs['CRA-PROGRESSIVE'] = progressive
    jobs.update({'GIFI':gifi,'T1-EFILE':efile,'T3-EFILE':efile,'CRA-GEOGRAPHY':geography,'T2-PE-FIELDS':pe_fields})
    from cra_document_sources import document_index,document_links,INDEXES
    jobs.update({k:document_index for k in INDEXES})
    from cra_xml_sources import inventory,schema
    jobs.update({'CRA-XML-INDEX':inventory,'CRA-XSD':schema})
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as ex:
        f={ex.submit(fn,k):k for k,fn in jobs.items()}
        for t in concurrent.futures.as_completed(f):
            k=f[t]
            try:out[k]=t.result();print(k,out[k]['count'],flush=True)
            except Exception as e:errors[k]=str(e);print(k,'FAILED',str(e),flush=True)
    # OOR depends on the just-validated (or retained) ELF catalogue.
    try:
        out['OOR']=oor('OOR');print('OOR',out['OOR']['count'],flush=True)
    except Exception as e:errors['OOR']=str(e);print('OOR FAILED',str(e),flush=True)
    # HTML field/value cross-references depend on the validated XSD snapshot.
    from cra_html_sources import specifications
    try:
        if 'CRA-XSD' in errors:raise ValueError('XSD refresh failed; retained snapshot')
        if 'T5013' in errors or t4068 is None:raise ValueError('T4068 refresh failed; retained snapshot')
        out['CRA-HTML-SPECS']=specifications('CRA-HTML-SPECS',t4068);print('CRA-HTML-SPECS',out['CRA-HTML-SPECS']['count'],flush=True)
    except Exception as e:errors['CRA-HTML-SPECS']=str(e);print('CRA-HTML-SPECS FAILED',str(e),flush=True)
    # Project verified document relationships on GitHub, not in the client.
    try:
        if any(k in errors for k in INDEXES):raise ValueError('document index refresh failed; retained projection')
        out['CRA-DOCUMENT-LINKS']=document_links(out);print('CRA-DOCUMENT-LINKS',out['CRA-DOCUMENT-LINKS']['count'],flush=True)
    except Exception as e:errors['CRA-DOCUMENT-LINKS']=str(e);print('CRA-DOCUMENT-LINKS FAILED',str(e),flush=True)
    from cra_filing_groups import filing_groups
    try:
        if any(k in errors for k in (*INDEXES,'CRA-DOCUMENT-LINKS')):raise ValueError('document refresh failed; retained filing groups')
        out['CRA-FILING-GROUPS']=filing_groups(out);print('CRA-FILING-GROUPS',out['CRA-FILING-GROUPS']['count'],flush=True)
    except Exception as e:errors['CRA-FILING-GROUPS']=str(e);print('CRA-FILING-GROUPS FAILED',str(e),flush=True)
    put('manifest.json',{'schema':1,'checkedUtc':datetime.datetime.now(datetime.timezone.utc).isoformat(),'sources':out,'errors':errors,'scope':'Public classifications and pre-credit bracket components only. No tax eligibility or final liability.'})
    if not out or errors:raise SystemExit(1)
if __name__=='__main__':main()
