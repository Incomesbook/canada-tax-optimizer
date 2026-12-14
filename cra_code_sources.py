"""CRA financial and reporting codes plus public T4127 components before credits."""
import re, json, collections, urllib.parse
import refresh_catalogues as m
from legal_code_sources import save
GIFI='https://www.canada.ca/en/revenue-agency/services/forms-publications/publications/rc4088/general-index-financial-information-gifi.html'
T1='https://www.canada.ca/en/revenue-agency/services/forms-publications/publications/rc4018/chapter-1.html'
T3='https://www.canada.ca/en/revenue-agency/services/forms-publications/publications/rc4657/chapter-1.html'
XML='https://www.canada.ca/en/revenue-agency/services/e-services/filing-information-returns-electronically-t4-t5-other-types-returns-overview/xml-specs.html'
SCH5='https://www.canada.ca/en/revenue-agency/services/forms-publications/forms/t2sch5.html'
CA=set('AB BC MB NB NL NS NT NU ON PE QC SK YT'.split())
T4127 = 'https://www.canada.ca/en/revenue-agency/services/forms-publications/payroll/t4127-payroll-deductions-formulas/t4127-jan/t4127-jan-payroll-deductions-formulas-computer-programs.html'
T4127_CAPTION = re.compile(r'Table 8\.\d+ Rates \(R, V\), income thresholds \(A\), and constants \(K, KP\) for (20\d\d)')
T4127_REGIONS = CA - {'QC'}
T4127_SCOPE = 'personal-before-credits-v1'


def _t4127_scale(a, rates, constants):
    federal = a[0] == 'Federal'
    if (a[1:2] != ['A'] or rates[:1] != ['R' if federal else 'V']
            or constants[:1] != ['K' if federal else 'KP']):
        raise ValueError('T4127 unexpected row labels')

    def cells(values, pattern):
        values = list(values)
        while values and not values[-1]:
            values.pop()
        if not values or any(not re.fullmatch(pattern, v) for v in values):
            raise ValueError('T4127 missing or invalid cell')
        return [int(v.replace(',', '').replace('.', '')) for v in values]

    integer = r'0|[1-9]\d{0,2}(?:,\d{3})*'
    starts = cells(a[2:], integer)
    bps = cells(rates[1:], r'0\.\d{4}')
    offset = cells(constants[1:], integer)
    if (len(starts) != len(bps) or len(starts) != len(offset) or len(starts) < 2
            or starts[0] != 0 or starts != sorted(set(starts)) or starts[-1] > 10000000
            or bps != sorted(set(bps)) or bps[0] <= 0 or bps[-1] > 6000):
        raise ValueError('T4127 invalid scale')
    accrued = 0
    for i, (lo, rate, k) in enumerate(zip(starts, bps, offset)):
        if i:
            accrued += (lo - starts[i - 1]) * bps[i - 1]
        # K/KP are whole-dollar payroll constants. Use only as independent controls.
        if abs(lo * rate - accrued - k * 10000) > 5000:
            raise ValueError('T4127 inconsistent deduction constant')
    return dict(zip(starts, bps))


def _combine_t4127(federal, regional):
    # [lower CAD, upper CAD, FED bp, regional bp, FED accrued, regional accrued].
    # Accumulators in 1/10000 cents. No rounding inside a bracket.
    cuts = sorted(federal.keys() | regional.keys())
    f = p = fr = pr = 0
    bands = []
    for lo, hi in zip(cuts, cuts[1:] + [None]):
        fr, pr = federal.get(lo, fr), regional.get(lo, pr)
        bands.append([lo, hi, fr, pr, f, p])
        if hi is not None:
            f += (hi - lo) * 100 * fr
            p += (hi - lo) * 100 * pr
    return bands


def progressive_rows(tables):
    years, out = set(), []
    for caption, rows in tables:
        matched = T4127_CAPTION.fullmatch(caption)
        if not matched:
            continue
        year = int(matched[1])
        if year in years or len(rows) != 1 + 3 * (1 + len(T4127_REGIONS)):
            raise ValueError('T4127 duplicate or incomplete table')
        years.add(year)
        scales = {}
        for a, rates, constants in zip(rows[1::3], rows[2::3], rows[3::3]):
            if not a or a[0] in scales:
                raise ValueError('T4127 duplicate region')
            scales[a[0]] = _t4127_scale(a, rates, constants)
        if set(scales) != T4127_REGIONS | {'Federal'}:
            raise ValueError('T4127 unexpected regions')
        for region in sorted(T4127_REGIONS):
            out.append(dict(namespace='CRA:T4127', code=region, table=str(year), year=year,
                            title=caption, source=T4127, scope=T4127_SCOPE,
                            bands=_combine_t4127(scales['Federal'], scales[region])))
    if len(years) < 2 or max(years) - min(years) + 1 != len(years):
        raise ValueError('T4127 missing consecutive editions')
    return out


def progressive(k):
    raw = m.download(T4127)
    rows = progressive_rows(m.tables(raw))
    years = sorted({r['year'] for r in rows})
    # Keep old identifiers after an edition rolls off. Never refresh the age of an archived scale.
    path = m.DATA / (k.lower() + '.json')
    if path.exists():
        prior = json.loads(path.read_text(encoding='utf-8'))
        if max(years) < max(prior['activeYears']) or min(years) > max(prior['activeYears']):
            raise ValueError('T4127 rollback or publication gap')
        rows.extend(dict(r, archived=True) for r in prior['rows'] if r['year'] < min(years))
    return save(k, T4127, raw, rows, activeYears=years, scope=T4127_SCOPE,
                bandFormat='loCAD,hiCAD,federalBP,regionalBP,federalCentBP,regionalCentBP',
                exclusions=['QC regional scale', 'credits', 'deductions', 'contributions',
                            'surtaxes', 'premiums', 'eligibility', 'final liability'])


def gifi(k):
    raw=m.download(GIFI);s=raw.decode('utf-8-sig')
    hh=[x for x in re.finditer(r'<h[234]\b[^>]*>.*?</h[234]>',s,re.S|re.I) if re.match(r'Appendix [AB] –',m.text(x[0]))]
    if len(hh)!=2 or not m.text(hh[0][0]).startswith('Appendix A'):raise ValueError('GIFI appendix boundaries')
    rows=[];groups={};notes=[]
    for t in re.findall(r'<table\b[^>]*>.*?</table>',s[hh[0].end():hh[1].start()],re.S|re.I):
        cap=re.search(r'<caption\b[^>]*>(.*?)</caption>',t,re.S|re.I);c=m.text(cap[1]) if cap else ''
        if not(c.startswith('GIFI codes for ') or c=='Farming income statement information'):raise ValueError('new GIFI table '+c)
        slug=re.sub('[^a-z0-9]+','-',c.removeprefix('GIFI codes for ').lower()).strip('-')
        n=0
        for r in re.findall(r'<tr\b[^>]*>.*?</tr>',t,re.S|re.I):
            a=re.findall(r'<t[dh]\b[^>]*>(.*?)</t[dh]>',r,re.S|re.I);v=[m.text(x) for x in a]
            if v in (['GIFI code','GIFI name'],['Code','Description']):continue
            if len(v)>=2 and v[0].startswith('Items '):
                notes.append({'group':c,'codeRange':v[0],'description':v[1]});continue
            z=re.fullmatch(r'\*?(\d{4})(?: Footnote)?',v[0] if v else '')
            if not z or len(v)<2 or any(v[2:]) or not v[1]:raise ValueError('unparsed GIFI row '+repr(v)[:200])
            first=re.split(r'<br\s*/?>|</p>|<ul\b',a[1],maxsplit=1,flags=re.I)[0];title=m.text(first) or v[1]
            rows.append(dict(namespace='CRA:GIFI:'+slug,code=z[1],title=title,source=GIFI,table=c,description=v[1],printedCode=v[0],scope='Financial statement reporting item; generic items are not subtotals; no inference of deductibility or cash expense'))
            n+=1
        groups[c]=n
    if len(groups)!=16 or len(rows)<775 or not {'1001','8715','8764','8861','9368','9990','9999','1787','2860','2920','8160','8224','0001','0002','0003'}.issubset({r['code'] for r in rows}):raise ValueError('GIFI coverage')
    return save(k,GIFI,raw,rows,groups=groups,section='RC4088 Appendix A',uniqueCodes=len({r['code'] for r in rows}),notes=notes)
def efile_presentation(row):
    """Use the official table heading for scope; never derive eligibility from line number."""
    heading = row.get('description','').split(' · ',1)[0]
    match = re.fullmatch(r'Line numbers used on SFD type \d+ [–-] (.+?) \(Form [^)]+\)',heading)
    context = match.group(1) if match else ''
    return {'version':1,'code':row['code'],'title':row['title'],
            'rowContext':context,'visible':True}

def efile(k):
    guide,url,minimum=('RC4018',T1,1178) if k=='T1-EFILE' else ('RC4657',T3,902)
    raw=m.download(url);s=raw.decode('utf-8-sig')
    title=[m.text(t) for t in re.findall(r'<h1\b[^>]*>.*?</h1>',s,re.S|re.I)]
    if len(title)!=1:raise ValueError('EFILE title')
    rows=[];groups={};seen=set();conflicts=[]
    for c,tab in m.tables(raw):
        if not c.startswith('Line numbers used'):continue
        h=tab[0];has_type=h==['Line','$/¢/N','Description','Returns, schedules and forms'] or h==['Line','$/¢/N','Description','Forms']
        if not has_type and h!=['Line','Description','Forms']:raise ValueError('EFILE schema '+repr(h))
        if c in groups:raise ValueError('duplicate table caption')
        groups[c]=len(tab)-1
        for r in tab[1:]:
            if len(r)!=len(h) or not re.fullmatch(r'\d{1,5}',r[0]) or not r[-1] or not r[-2]:raise ValueError('unparsed EFILE row')
            code=r[0];form=r[-1];label=r[-2];typ=r[1] if has_type else '$'
            ns='CRA:'+guide+':'+('SFD' if 'SFD' in c else 'EFILE')+':'+form
            identity=(ns,code,c);table=c
            if identity in seen:
                # The source can use a code twice for different descriptions. Keep both, do not resolve the conflict.
                table=c+' | '+label;conflicts.append({'namespace':ns,'code':code,'table':c,'description':label})
            seen.add(identity)
            rows.append(dict(namespace=ns,code=code,title=label,source=url,table=table,form=form,fieldType=typ,description=c+' · '+form+' · '+typ,scope='Published valid transmission line, not a tax rate or independent income/expense'))
    if len(rows)<minimum or len(groups)<(2 if k=='T1-EFILE' else 15):raise ValueError('EFILE coverage')
    for r in rows:r['presentation']=efile_presentation(r)
    return save(k,url,raw,rows,documentTitle=title[0],groups=groups,conflicts=conflicts)
def geography(k):
    raw=m.download(T1);rows=[]
    tables=[t for c,t in m.tables(raw) if c=='Provincial and territorial alpha characters']
    if len(tables)!=1:raise ValueError('RC4018 geography')
    for r in tables[0][1:]:
        if len(r)!=2 or not re.fullmatch('[A-Z]{2}',r[0]) or not r[1]:raise ValueError('province row')
        rows.append(dict(namespace='CRA:RC4018:Appendix-A',code=r[0],title=r[1],source=T1,scope='T1 EFILE province or territory alpha characters'))
    if {r['code'] for r in rows}!=CA|{'EX'}:raise ValueError('T1 geography coverage')
    # Current and forthcoming information-return versions are separate source contexts.
    idx=m.download(XML)
    links=sorted({v for v,t in m.links(idx,XML) if re.search(r'/t4-\d{4}\.html$',v)})
    if len(links)<2:raise ValueError('T4 versions')
    hashes={T1:m.sha(raw),XML:m.sha(idx)}
    for u in links:
        b=m.download(u);hashes[u]=m.sha(b);year=re.search(r'/t4-(\d{4})\.html$',u)[1]
        p=[m.text(t) for t in re.findall(r'<p\b[^>]*>.*?</p>',b.decode('utf8'),re.S|re.I) if '&lt;empt_prov_cd&gt;' in t]
        if len(p)!=1:raise ValueError('T4 POE field')
        z=re.findall(r'(?<![A-Z])([A-Z]{2})\s+-\s+(.+?)(?=\s+[A-Z]{2}\s+-\s+|$)',p[0].split('Use the following abbreviations:')[-1])
        if {c for c,t in z}!=CA|{'US','ZZ'}:raise ValueError('T4 POE coverage')
        for c,t in z:rows.append(dict(namespace='CRA:T4:'+year+':Box10',code=c,title=t,source=u,table=year,scope='Province, territory or country of employment; not residence or permanent establishment'))
    return save(k,T1,raw,rows,sourceHashes=hashes)
def pe_fields(k):
    # The PDF is disallowed by robots for automated retrieval. These are visually reviewed
    # printed field numbers, not general jurisdiction codes. Monitor index revision and fail closed.
    raw=m.download(SCH5);links=[v for v,t in m.links(raw,SCH5) if t.startswith('Standard print PDF (')]
    expected='https://www.canada.ca/content/dam/cra-arc/formspubs/pbg/t2sch5/t2sch5-10-26e.pdf'
    if links!=[expected]:raise ValueError('Schedule 5 print edition changed; manual review needed')
    data=[('003','NL','Newfoundland and Labrador'),('004','NL-OFFSHORE','Newfoundland and Labrador Offshore'),('005','PE','Prince Edward Island'),('007','NS','Nova Scotia'),('008','NS-OFFSHORE','Nova Scotia Offshore'),('009','NB','New Brunswick'),('011','QC','Quebec'),('013','ON','Ontario'),('015','MB','Manitoba'),('017','SK','Saskatchewan'),('019','AB','Alberta'),('021','BC','British Columbia'),('023','YT','Yukon'),('025','NT','Northwest Territories'),('026','NU','Nunavut'),('027','OUTSIDE','Outside Canada')]
    rows=[]
    for c,j,t in data:
        rows.append(dict(namespace='CRA:T2SCH5:2601:PE',code=c,title=t,source=SCH5,jurisdiction=j,description='Part 1 column A checkbox field; salaries '+str(100+int(c)).zfill(3)+'; revenue '+str(140+int(c)).zfill(3),salaryField=str(100+int(c)).zfill(3),revenueField=str(140+int(c)).zfill(3),documentUrl=expected,scope='Reviewed printed field identifier, not generic region code'))
    return save(k,SCH5,raw,rows,documentUrl=expected,edition='10/2026',verification='Manual visual review of page 2, 2026-12-13; automatic index-link monitoring only, PDF content retrieval disallowed by robots')
