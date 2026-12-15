"""Refresh only public CRA annual registered-plan dollar limits.
No account data, contribution room, liability, or inference from unpublished cells.
Uses the existing catalogue transport (host, redirect, robots and size gates).
"""
import datetime as dt
import json
import os
import re
import tempfile
from decimal import Decimal
import refresh_catalogues as transport

URL='https://www.canada.ca/en/revenue-agency/services/tax/registered-plans-administrators/pspa/mp-rrsp-dpsp-tfsa-limits-ympe.html'
KEY='CRA-REGISTERED-LIMITS'
KIND='registered-plan-limit'
SCOPE='published statutory annual dollar limit; not individual contribution or deduction room'
SHAPES=(
    (('Year','MP limit','DB limit','RRSP dollar limit','DPSP limit (1/2 MP limit)','YMPE','YAMPE'),('MP','DB','RRSP','DPSP','YMPE','YAMPE'),1990,2028),
    (('Year','TFSA dollar limit','ALDA dollar limit'),('TFSA','ALDA'),2009,2027),
)
MARKERS={'-','n/a','(Old limits)','1/9 the money purchase limit'}

def parse_limits(raw, current_year):
    tables=list(transport.tables(raw))
    rows=[]
    for header,keys,start,minimum_end in SHAPES:
        found=[t for _,t in tables if tuple(t[0])==header]
        if len(found)!=1:raise ValueError('registered limits table identity')
        years=[]
        for row in found[0][1:]:
            if len(row)!=len(header) or not re.fullmatch(r'(19|20)\d{2}',row[0]):raise ValueError('registered limits row')
            year=int(row[0]);years.append(year)
            for key,value in zip(keys,row[1:]):
                amount=None
                if re.fullmatch(r'\$(?:[1-9]\d{0,2}(?:,\d{3})+|\d+)(?:\.\d{2})?',value):
                    amount=Decimal(value[1:].replace(',',''))
                    if not 0<amount<=10000000:raise ValueError('registered limit bound')
                elif value not in MARKERS:raise ValueError('registered limit marker')
                rows.append(dict(year=year,region='FED',kind=KIND,parameter=key,amount_CAD=None if amount is None else str(amount),published_value=value,source=URL,scope=SCOPE))
        if not years or years!=list(range(years[0],start-1,-1)) or years[0]<minimum_end or current_year not in years:
            raise ValueError('registered limit years')
    vals={(r['year'],r['parameter']):Decimal(r['amount_CAD']) if r['amount_CAD'] is not None else None for r in rows}
    for y in {r['year'] for r in rows}:
        mp,dpsp,ym,ya=(vals.get((y,k)) for k in ('MP','DPSP','YMPE','YAMPE'))
        if mp is not None and dpsp is not None and 2*dpsp!=mp:raise ValueError('DPSP/MP mismatch')
        if ym is not None and ya is not None and ya<=ym:raise ValueError('YAMPE mismatch')
    return rows

def updated_snapshot(old, raw, checked):
    if old.get('schema')!=1 or old.get('production_eligible') is not False or old.get('complete') is not False or 'actual_tax_CAD' not in old or old['actual_tax_CAD'] is not None:
        raise ValueError('reviewed reference scope')
    if old['sourceKinds'].get(KIND)!=[KEY] or old['sources'][KEY].get('url')!=URL:
        raise ValueError('registered limit source identity')
    t=dt.datetime.fromisoformat(checked)
    if t.tzinfo is None or t>dt.datetime.now(dt.timezone.utc)+dt.timedelta(minutes=5) or t<dt.datetime.fromisoformat(old['sources'][KEY]['checked']):
        raise ValueError('registered limit observation time')
    rows=parse_limits(raw,t.year)
    prior=[r for r in old['rows'] if r['kind']==KIND]
    identity=lambda r:(r['year'],r['parameter'])
    if not prior or len({identity(r) for r in prior})!=len(prior) or not {identity(r) for r in prior}.issubset({identity(r) for r in rows}):
        raise ValueError('registered limit history removed')
    out=dict(old)
    out['sources']={**old['sources'],KEY:{'url':URL,'status':'ok','checked':checked,'sha256':transport.sha(raw)}}
    out['rows']=[]
    inserted=False
    for r in old['rows']:
        if r['kind']==KIND:
            if not inserted:out['rows'].extend(rows);inserted=True
        else:out['rows'].append(r)
    return out

def refresh(path,fetch=transport.download):
    old_bytes=path.read_bytes()
    raw=fetch(URL)
    checked=dt.datetime.now(dt.timezone.utc).isoformat()
    out=updated_snapshot(json.loads(old_bytes),raw,checked)
    data=(json.dumps(out,ensure_ascii=False,separators=(',',':'))+'\n').encode('utf8')
    fd,tmp=tempfile.mkstemp(prefix=path.name+'.',suffix='.tmp',dir=path.parent)
    try:
        with os.fdopen(fd,'wb') as f:f.write(data);f.flush();os.fsync(f.fileno())
        if path.read_bytes()!=old_bytes:raise ValueError('concurrent reference change')
        os.replace(tmp,path)
        if path.read_bytes()!=data:raise ValueError('reference readback')
    finally:
        if os.path.exists(tmp):os.unlink(tmp)
    print(KEY,len([r for r in out['rows'] if r['kind']==KIND]),out['sources'][KEY]['sha256'],flush=True)
    return out

if __name__=='__main__':
    refresh(transport.ROOT/'planner-api'/'personal-reviewed-reference.json')
