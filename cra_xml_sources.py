"""CRA official XML schema inventories and enumerated values, with exact source scope."""
import collections, concurrent.futures, io, re, zipfile, xml.etree.ElementTree as E
import refresh_catalogues as m
from legal_code_sources import save
from cra_code_sources import XML
INDEX='https://www.canada.ca/en/revenue-agency/services/e-services/filing-information-returns-electronically-t4-t5-other-types-returns-overview/filing-information-returns-electronically-t4-t5-other-types-returns-what-you-should-know-before.html'
N='{http://www.w3.org/2001/XMLSchema}'
def inventory(k):
    raw=m.download(XML);items={}
    for u,title in m.links(raw,XML):
        z=re.search(r'/([^/]+)-(\d{4})\.html$',u)
        if not z or not re.match(r'^\d{4}\s*:',title) or not (re.search(r'/t619-\d{4}/',u) or z[1]=='t619'):continue
        key=(z[2],z[1].upper())
        if key in items and items[key]['source']!=u:raise ValueError('duplicate form edition')
        items[key]=dict(namespace='CRA:XML:INDEX:'+z[2],code=z[1].upper(),title=title,source=u,table=z[2],scope='Published HTML specification index entry; not a parsed field or tax rule')
    if len(items)<61:raise ValueError('specification index coverage')
    return save(k,XML,raw,list(items.values()),editionCounts=dict(collections.Counter(y for y,f in items)))
def schema(k):
    raw=m.download(INDEX)
    archives={}
    for u,t in m.links(raw,INDEX):
        name=u.rsplit('/',1)[-1]
        z=re.fullmatch(r'(xmlschm|partXXxmlschm|partXIXxmlschm)1-(\d{2})-(\d+)\.zip',name,re.I)
        if z:archives[(z[1].lower(),'20'+z[2],int(z[3]))]=u
    if len(archives)<5:raise ValueError('archive inventory')
    rows=[];files=[];summaries=[]
    def read_archive(item):
        (family,year,rev),url=item
        b=m.download(url);key=family+':'+year+':'+str(rev)
        rr=[];ff=[];cnt=collections.Counter()
        with zipfile.ZipFile(io.BytesIO(b)) as z:
            members=[x for x in z.infolist() if not x.is_dir()]
            if len(members)>1000 or sum(x.file_size for x in members)>50000000 or len({x.filename for x in members})!=len(members):raise ValueError('archive limits')
            for info in members:
                if not info.filename.lower().endswith('.xsd'):raise ValueError('unexpected archive member '+info.filename)
                rawx=z.read(info);root=E.fromstring(rawx)
                if root.tag!=N+'schema':raise ValueError('not XSD')
                f=info.filename
                count=collections.Counter(e.tag.split('}')[-1] for e in root.iter() if e.tag.startswith(N))
                cnt.update(count)
                ff.append(dict(archive=key,file=f,sha256=m.sha(rawx),bytes=len(rawx),targetNamespace=root.get('targetNamespace',''),counts=dict(count)))
                # Walk all elements, preserving stable hierarchical XML positions, including anonymous types.
                def walk(node,path):
                    if node.tag==N+'enumeration':
                        value=node.get('value')
                        if value is None:raise ValueError('enumeration without value')
                        if value=='':display='(empty string)'
                        else:display=value
                        doc=' '.join(' '.join(x.itertext()).strip() for x in node.iter(N+'documentation')).strip()
                        parent=path.rsplit('/',1)[0]
                        # Exact XSD context, no invented meaning for unlabeled values.
                        rr.append(dict(namespace='CRA:XSD:'+key+':'+f,code=display,title=doc or 'Allowed XML value',source=url,table=path,fieldPath=parent,rawValue=value,description=parent,archive=key,schemaFile=f,scope='Exact XSD enumeration; not a standalone tax or financial category'))
                    seen=collections.Counter()
                    for child in node:
                        name=child.tag.split('}')[-1];label=child.get('name') or child.get('ref') or ''
                        stem=name+(':'+label if label else '')
                        seen[stem]+=1
                        walk(child,path+'/'+stem+'['+str(seen[stem])+']')
                walk(root,'schema')
                if len([r for r in rr if r['schemaFile']==f])!=count['enumeration']:raise ValueError('enumeration coverage '+f)
        return rr,ff,dict(archive=key,url=url,sha256=m.sha(b),bytes=len(b),files=len(ff),counts=dict(cnt))
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as ex:
        for rr,ff,meta in ex.map(read_archive,sorted(archives.items())):
            rows.extend(rr);files.extend(ff);summaries.append(meta)
    if len(rows)!=sum(x['counts'].get('enumeration',0) for x in summaries):raise ValueError('aggregate coverage')
    return save(k,INDEX,raw,rows,archives=summaries,files=files,scope='Every explicit xs:enumeration occurrence in all discovered schema archives. Patterns, free-text fields, HTML-only business rules and tax applicability are not enumeration values.')
