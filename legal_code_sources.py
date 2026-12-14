"""Additional registry and ISO legal-form identifiers; never tax eligibility."""
import re, json, urllib.request, urllib.parse, urllib.robotparser
import refresh_catalogues as m
QC='https://www.quebec.ca/entreprises-et-travailleurs-autonomes/obtenir-renseignements-entreprise/recherche-registre-entreprises/sigles-termes-utilises'
ELF='https://www.gleif.org/en/lei-data/code-lists/iso-20275-entity-legal-forms-code-list'
def save(k,source,raw,rows,**meta):
    path=k.lower()+'.json';old=m.DATA/path
    def keys(rs):return {(r['namespace'],r['code'],r.get('table','')) for r in rs}
    if len(keys(rows))!=len(rows):raise ValueError('duplicate')
    if old.exists() and not keys(json.loads(old.read_text(encoding='utf-8'))['rows']).issubset(keys(rows)):raise ValueError('removed identifier; review')
    return {'kind':k,'count':len(rows),'source':source,'sourceSha256':m.sha(raw),**meta,'data':m.put(path,{'kind':k,'source':source,**meta,'rows':rows})}
def quebec(k):
    raw=m.download(QC);s=raw.decode('utf-8-sig')
    h=re.search(r'<h2\b[^>]*>\s*Formes juridiques d’entreprises\s*</h2>(.*?)<h2\b',s,re.S|re.I)
    if not h:raise ValueError('QC section')
    rows=[]
    for a,b in re.findall(r'<h3\b[^>]*>(.*?)</h3>(.*?)(?=<h3\b|$)',h[1],re.S|re.I):
        group=m.text(a);p=re.fullmatch(r'(11|22|33)\s*-\s*(.+)',group)
        if not p:raise ValueError('QC group')
        for line in re.split(r'<br\s*/?>',b,flags=re.I):
            t=m.text(line);r=re.fullmatch(r'([A-Z]{2,8})\s*:\s*(.+)',t)
            if not r:raise ValueError('QC row '+t)
            rows.append(dict(namespace='REQ:QC',code=r[1],title=r[2],source=QC,jurisdiction='QC',parent=p[1],description=group,scope='registry abbreviation, not a tax regime'))
    if not set('AU CIE COP MUT PMSBL SA SMU SYC IND ASS AUG SEC SENC SENCRL SEP SOC'.split()).issubset({r['code'] for r in rows}):raise ValueError('QC coverage')
    return save(k,QC,raw,rows)
def elf(k):
    index=m.download(ELF)
    candidates=[(tuple(map(int,v.split('.'))),u) for u,t in m.links(index,ELF) if u.lower().endswith('.csv') and (r:=re.search(r'Entity Legal Forms Code List \(Version ([\d.]+)\s*\)',t)) for v in [r[1]]]
    if not candidates:raise ValueError('ELF release link')
    version,u=max(candidates)
    robot=urllib.robotparser.RobotFileParser();robot.parse(m.get('https://www.gleif.org/robots.txt').decode('utf8').splitlines())
    def permitted(url):
        q=urllib.parse.urlsplit(url)
        return q.scheme=='https' and q.hostname=='www.gleif.org' and robot.can_fetch(m.UA,url)
    class Redirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self,req,fp,code,msg,headers,newurl):
            if not permitted(newurl):raise ValueError('ELF redirect refused')
            return super().redirect_request(req,fp,code,msg,headers,newurl)
    if not permitted(u):raise ValueError('ELF robots')
    with urllib.request.build_opener(Redirect()).open(urllib.request.Request(u,headers={'User-Agent':m.UA}),timeout=30) as r:
        raw=r.read(20000001);resolved=r.geturl()
    if not raw or len(raw)>20000000:raise ValueError('ELF size')
    rows=[]
    for r in m.csvrows(raw):
        if m.field(r,'Country Code (ISO 3166-1)')!='CA':continue
        c=m.field(r,'ELF Code');jur=m.field(r,'Country sub-division code (ISO 3166-2)') or 'CA';title=m.field(r,'Entity Legal Form name Local name');status=m.field(r,'ELF Status ACTV/INAC');lang=m.field(r,'Language Code (ISO 639-1)')
        if not re.fullmatch(r'[A-Z0-9]{4}',c) or not re.fullmatch(r'CA(?:-[A-Z]{2})?',jur) or not title or status not in ('ACTV','INAC') or not lang:raise ValueError('ELF row')
        rows.append(dict(namespace='ISO:20275:'+jur,code=c,title=title,source=ELF,jurisdiction=jur,status=status,language=lang,table=lang,description='ELF '+status+' · '+lang,abbreviations=m.field(r,'Abbreviations Local language'),scope='LEI legal-form identifier, not tax eligibility'))
    if len(rows)<257 or len({r['code'] for r in rows})<234:raise ValueError('ELF coverage')
    return save(k,ELF,raw,rows,version='.'.join(map(str,version)),downloadSource=resolved,licence='CC0',uniqueCodes=len({r['code'] for r in rows}))

OOR='https://www.gleif.org/en/lei-data/code-lists/iso-5009-official-organizational-roles-code-list'
def oor(k):
    index=m.download(OOR)
    candidates=[(tuple(map(int,r[1].split('.'))),u) for u,t in m.links(index,OOR) if u.lower().endswith('.csv') and (r:=re.search(r'Official Organizational Roles Code List \(version ([\d.]+)\s*\)',t,re.I))]
    if not candidates:raise ValueError('OOR release link')
    version,u=max(candidates)
    robot=urllib.robotparser.RobotFileParser();robot.parse(m.get('https://www.gleif.org/robots.txt').decode('utf8').splitlines())
    def permitted(url):
        q=urllib.parse.urlsplit(url)
        return q.scheme=='https' and q.hostname=='www.gleif.org' and robot.can_fetch(m.UA,url)
    class Redirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self,req,fp,code,msg,headers,newurl):
            if not permitted(newurl):raise ValueError('OOR redirect refused')
            return super().redirect_request(req,fp,code,msg,headers,newurl)
    if not permitted(u):raise ValueError('OOR robots')
    with urllib.request.build_opener(Redirect()).open(urllib.request.Request(u,headers={'User-Agent':m.UA}),timeout=30) as r:
        raw=r.read(20000001);resolved=r.geturl()
    if not raw or len(raw)>20000000:raise ValueError('OOR size')
    elf=json.loads((m.DATA/'elf.json').read_text(encoding='utf8'))
    targets={(r['jurisdiction'],r['code']) for r in elf['rows']}
    rows=[]
    for r in m.csvrows(raw):
        if m.field(r,'Country Code (ISO 3166-1)')!='CA':continue
        c=m.field(r,'OOR Code');jur=m.field(r,'Country sub-division code (ISO 3166-2)') or 'CA';parent=m.field(r,'ELF Code');title=m.field(r,'Official Organizational Role (OOR)');status=m.field(r,'OOR Status ACTV/INAC');lang=m.field(r,'Language Code (ISO 639-1)');law=m.field(r,'Applicable legislation / regulation');form=m.field(r,'Entity Legal Form name Local name (ELF)')
        if not re.fullmatch(r'[A-Z0-9]{6}',c) or (jur,parent) not in targets or not title or not form or status not in ('ACTV','INAC') or not lang:raise ValueError('OOR row or missing ELF '+c)
        rows.append(dict(namespace='ISO:5009:'+jur+':'+parent,code=c,title=title,source=OOR,jurisdiction=jur,parent=parent,formTitle=form,language=lang,table=lang,status=status,legislation=law,description='ELF '+parent+' · '+form+' · OOR '+status+' · '+law,scope='official organizational role; not employment or tax status'))
    if len(rows)<211 or len({r['code'] for r in rows})<168:raise ValueError('OOR coverage')
    return save(k,OOR,raw,rows,version='.'.join(map(str,version)),downloadSource=resolved,licence='CC0',uniqueCodes=len({r['code'] for r in rows}),forms=len({r['parent'] for r in rows}))
