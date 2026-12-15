"""Statistics Canada employment trees and historical NOC correspondence."""
import re, json, time, datetime, email.utils, urllib.error, urllib.parse, urllib.robotparser
import refresh_catalogues as m

class EmploymentFetch:
    """Bounded transient retries, sharing the existing crawl-delay clock."""
    def __init__(self,get,clock=time.monotonic,sleep=time.sleep):
        self.get,self.clock,self.sleep=get,clock,sleep
        self.delay,self.last=10,None

    @staticmethod
    def retry_after(exc):
        if not isinstance(exc,urllib.error.HTTPError):return 0
        value=exc.headers.get('Retry-After') if exc.headers else None
        if not value:return 0
        try:
            if value.strip().isdigit():return int(value)
            date=email.utils.parsedate_to_datetime(value)
            if date.tzinfo is None:return None
            return max(0,(date-datetime.datetime.now(datetime.timezone.utc)).total_seconds())
        except (TypeError,ValueError,OverflowError):return None

    def __call__(self,url):
        wait=self.delay
        for attempt in range(3):
            if self.last is not None:self.sleep(max(0,wait-(self.clock()-self.last)))
            self.last=self.clock()
            try:return self.get(url)
            except (urllib.error.URLError,TimeoutError) as exc:
                transient=(exc.code in (502,503,504) if isinstance(exc,urllib.error.HTTPError)
                           else isinstance(exc,TimeoutError) or isinstance(getattr(exc,'reason',None),TimeoutError))
                if not transient or attempt==2:raise
                after=self.retry_after(exc)
                if after is None or after>60:raise
                self.last=self.clock() # Retry-After starts at the failed response.
                wait=max(self.delay,10*(2**attempt),after)
                print('EMPLOYMENT transient retry',attempt+1,'of 2',flush=True)

def employment(k):
    host='https://www23.statcan.gc.ca'
    request=EmploymentFetch(m.get)
    robot=urllib.robotparser.RobotFileParser()
    robot.parse(request(host+'/robots.txt').decode('utf-8-sig').splitlines())
    request.delay=max(10,robot.crawl_delay(m.UA) or 0)
    request.last=request.clock()
    evidence={}
    def fetch(u):
        q=urllib.parse.urlsplit(u)
        if q.scheme!='https' or q.hostname!='www23.statcan.gc.ca' or q.path!='/imdb/p3VD.pl' or not robot.can_fetch(m.UA,u):raise ValueError('invalid URL or robots denied')
        b=request(u);evidence[u]=m.sha(b);return b
    out=[]
    for ns,tvd in {'COW':'1305438','LFS':'114258','TYPEWORK':'138491'}.items():
        root=host+'/imdb/p3VD.pl?Function=getVD&TVD='+tvd
        raw=fetch(root)
        rr=[t for _,t in m.tables(raw) if len(t[0])==2 and t[0][0]=='Code']
        if len(rr)!=1:raise ValueError(ns+' root table')
        top={}
        for url,label in m.links(raw,root):
            q=urllib.parse.parse_qs(urllib.parse.urlsplit(url).query)
            if q.get('TVD')==[tvd] and q.get('Function')==['getVD'] and q.get('CPV') and q.get('CLV'):
                top[q['CPV'][0]]=url
        expected={'COW':{'1','2'},'LFS':{'1','2'},'TYPEWORK':{'8.1','8.2'}}[ns]
        if set(top)!=expected:raise ValueError(ns+' root coverage')
        codes=set()
        for c,url in top.items():
            q=urllib.parse.parse_qs(urllib.parse.urlsplit(url).query)
            if int(q['CLV'][0])>=int(q['MLV'][0]):
                label=next(r[1] for r in rr[0][1:] if re.match(r'^'+re.escape(c)+r'(?:\s|[A-Za-z])',r[0]))
                out.append(dict(namespace='StatCan:'+ns,code=c,title=label,parent='',level=1,source=url))
                codes.add(c);continue
            branch=url.replace('Function=getVD','Function=getVDStruct')
            b=fetch(branch);s=b.decode('utf-8-sig')
            u=re.search(r'<ul\b[^>]*class="list-group hidden-xs"[^>]*>(.*?)</ul>',s,re.S|re.I)
            if not u:raise ValueError(ns+' missing structure')
            stack={}
            for row in re.split(r'(?=<li\b)',u[1],flags=re.I):
                if not row.strip():continue
                t=re.match(r'<li\b[^>]*class="list-group-item indent-(\d+)"[^>]*>(.*)',row,re.S|re.I)
                if not t:raise ValueError(ns+' unexpected tree row')
                l=int(t[1]);v=m.text(t[2]);part=re.fullmatch(r'([0-9]+(?:\.[0-9]+)*)\s*-\s*(.+)',v)
                if not part or l<1 or (l>1 and l-1 not in stack):raise ValueError(ns+' invalid tree row '+v)
                code,title=part.groups()
                if code in codes:raise ValueError(ns+' duplicate '+code)
                parent=stack[l-1] if l>1 else ''
                if not parent and code!=c:raise ValueError(ns+' unexpected root')
                stack={i:x for i,x in stack.items() if i<l};stack[l]=code;codes.add(code)
                out.append(dict(namespace='StatCan:'+ns,code=code,title=title,parent=parent,level=l,source=branch))
        minimum={'COW':12,'LFS':6,'TYPEWORK':14}[ns]
        if len(codes)<minimum:raise ValueError(ns+' incomplete '+str(len(codes)))
        print(ns,len(codes),flush=True)
    old=m.DATA/'employment.json'
    if old.exists() and not {(r['namespace'],r['code']) for r in json.loads(old.read_text(encoding='utf-8'))['rows']}.issubset({(r['namespace'],r['code']) for r in out}):raise ValueError('employment code removed: review')
    source=host+'/imdb/p3VD.pl?Function=getVD&TVD=1305438'
    return {'kind':k,'count':len(out),'source':source,'sourceHashes':evidence,'data':m.put('employment.json',{'kind':k,'source':source,'rows':out})}

def correspondence(k):
    u='https://www.statcan.gc.ca/en/subjects/standard/noc/2026/v1.0/correspondence-noc2021v1.0-noc2026v1.0'
    a=[v for v,t in m.links(m.download(u),u) if v.endswith('.csv') and 'Correspondence' in t]
    if len(set(a))!=1:raise ValueError('correspondence file')
    b=m.download(a[0]);out=[]
    for r in m.csvrows(b):
        sl=m.field(r,'Source Hierarchical Level/Niveau hiérarchique source');tl=m.field(r,'Target Hierarchical Level/Niveau hiérarchique cible')
        sc=m.field(r,'Source Code/Code source');tc=m.field(r,'Target Code/Code cible');st=m.field(r,'Source Title');tt=m.field(r,'Target Title')
        if not sl.isdigit() or not tl.isdigit() or not sc.isdigit() or not tc.isdigit() or not st or not tt:raise ValueError('unmapped or incomplete correspondence row')
        out.append(dict(namespace='StatCan:NOC:2021-2026',code=sc,title=st,source=u,table=sl+'|'+tl+'|'+tc,sourceLevel=int(sl),targetLevel=int(tl),targetCode=tc,targetTitle=tt,mapType=m.field(r,'Map type (NOC 2021 to NOC 2026)'),change=m.field(r,'Source GSIM Type of Change'),description=m.field(r,'Explanatory Note')))
    if len(out)<885 or len({(r['code'],r['table']) for r in out})!=len(out):raise ValueError('correspondence coverage or duplicate')
    return {'kind':k,'count':len(out),'source':u,'sourceSha256':m.sha(b),'data':m.put('noc-correspondence-2021-2026.json',{'kind':k,'source':u,'rows':out,'migration':'Reference only; never auto-replace ambiguous or changed codes.'})}
