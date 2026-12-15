"""Recover reviewed transient classification outages in disposable CI.
Retain a complete, hash-verified classification snapshot at its original date.
Independent tax reference refresh may then proceed; no stale data relabeling.
"""
import datetime as dt
import hashlib
import json
import os
import pathlib
import re
import subprocess
import tempfile

ROOT=pathlib.Path(__file__).resolve().parent
MAX_AGE=dt.timedelta(hours=48)
MANIFEST='catalogues/manifest.json'
REASONS={'The read operation timed out','timed out','<urlopen error timed out>'}
GATEWAY_REASONS={'HTTP Error 502: Bad Gateway','HTTP Error 503: Service Unavailable','HTTP Error 504: Gateway Timeout'}
RECOVERABLE=frozenset(('EMPLOYMENT','NOC','NUANS'))

def git(root,*args):
    return subprocess.check_output(['git','-C',str(root),*args],timeout=30)

def utc(value):
    t=dt.datetime.fromisoformat(value)
    if t.tzinfo is None:raise ValueError('classification timestamp timezone')
    return t.astimezone(dt.timezone.utc)

def safe_path(root,rel):
    if not isinstance(rel,str) or not re.fullmatch(r'catalogues/[A-Za-z0-9_./-]+\.json',rel) or '..' in pathlib.PurePosixPath(rel).parts:
        raise ValueError('classification artifact path')
    p=root/rel
    if p.resolve()!=root.resolve()/rel or p.is_symlink():raise ValueError('classification artifact redirect')
    return p

def exact(raw,ref):
    if len(raw)!=ref['bytes'] or hashlib.sha256(raw).hexdigest()!=ref['sha256']:
        raise ValueError('classification artifact hash')
    return raw

def prior_artifacts(root,manifest):
    if manifest.get('schema')!=1 or manifest.get('errors')!={} or not manifest.get('sources'):
        raise ValueError('prior classification incomplete')
    out={}
    for entry in manifest['sources'].values():
        refs=[entry[k] for k in ('data','structure','elements') if k in entry]
        if not refs:raise ValueError('prior classification artifact missing')
        for ref in refs:
            rel=ref['path'];safe_path(root,rel)
            raw=exact(git(root,'show','HEAD:'+rel),ref)
            json.loads(raw)
            if rel in out and out[rel]!=raw:raise ValueError('prior classification artifact conflict')
            out[rel]=raw
    return out

def atomic(path,raw):
    path.parent.mkdir(parents=True,exist_ok=True)
    fd,tmp=tempfile.mkstemp(prefix=path.name+'.',suffix='.tmp',dir=path.parent)
    try:
        with os.fdopen(fd,'wb') as f:f.write(raw);f.flush();os.fsync(f.fileno())
        if pathlib.Path(tmp).read_bytes()!=raw:raise ValueError('classification staged bytes')
        os.replace(tmp,path)
        if path.read_bytes()!=raw:raise ValueError('classification readback')
    finally:
        if os.path.exists(tmp):os.unlink(tmp)

def recover(root,now=None):
    root=pathlib.Path(root).resolve()
    if pathlib.Path(git(root,'rev-parse','--show-toplevel').decode().strip()).resolve()!=root:
        raise ValueError('classification checkout root')
    head=git(root,'rev-parse','HEAD').decode().strip()
    if not re.fullmatch(r'[a-f0-9]{40}',head):raise ValueError('classification checkout commit')
    path=safe_path(root,MANIFEST)
    failed_bytes=path.read_bytes();failed=json.loads(failed_bytes)
    prior=json.loads(git(root,'show','HEAD:'+MANIFEST))
    now=now or dt.datetime.now(dt.timezone.utc)
    attempted=utc(failed['checkedUtc']);retained=utc(prior['checkedUtc'])
    errors=failed.get('errors')
    if failed.get('schema')!=1 or not isinstance(errors,dict) or not errors or not set(errors)<=RECOVERABLE or any(v not in REASONS|GATEWAY_REASONS for v in errors.values()):
        raise ValueError('not a recoverable classification timeout')
    failed_keys=sorted(errors)
    if not retained<attempted<=now+dt.timedelta(minutes=5) or now-attempted>dt.timedelta(minutes=20) or now-retained>MAX_AGE or attempted-retained>MAX_AGE:
        raise ValueError('retained classification outside freshness window')
    if set(failed['sources'])!=set(prior['sources']) or any(k not in prior['sources'] or failed['sources'][k]!=prior['sources'][k] for k in failed_keys):
        raise ValueError('classification coverage or failed-source identity changed')
    originals=prior_artifacts(root,prior)
    # Do not pair newly published tax brackets with a superseded classification snapshot.
    a=prior['sources']['CRA-PROGRESSIVE']['data'];b=failed['sources']['CRA-PROGRESSIVE']['data']
    if a!=b or exact(safe_path(root,b['path']).read_bytes(),b)!=originals[a['path']]:
        raise ValueError('tax bracket data changed; retention unsafe')
    if git(root,'ls-files','--others','--exclude-standard','-z','--','catalogues'):
        raise ValueError('unexpected untracked classification files')
    changed=[x.decode('utf-8') for x in git(root,'diff','--name-only','-z','HEAD','--','catalogues').split(b'\0') if x]
    if MANIFEST not in changed:raise ValueError('missing failed classification manifest change')
    restores={}
    for rel in changed:
        p=safe_path(root,rel)
        old=git(root,'show','HEAD:'+rel)
        if rel!=MANIFEST:restores[rel]=old
    out=dict(prior)
    out['refreshAttempt']={'status':'retained-last-verified','reason':'classification-transient-delivery-failure' if any(v in GATEWAY_REASONS for v in errors.values()) else 'classification-transient-timeout','attemptedUtc':failed['checkedUtc'],'retainedCheckedUtc':prior['checkedUtc'],'retainedCommit':head,'failedSources':failed_keys}
    data=(json.dumps(out,ensure_ascii=False,separators=(',',':'))+'\n').encode('utf-8')
    # All validation before writes; Git HEAD remains the immutable backup.
    if path.read_bytes()!=failed_bytes or git(root,'rev-parse','HEAD').decode().strip()!=head:
        raise ValueError('classification concurrent change')
    for rel,raw in restores.items():atomic(safe_path(root,rel),raw)
    atomic(path,data)
    for rel,raw in originals.items():
        if safe_path(root,rel).read_bytes()!=raw:raise ValueError('retained artifact readback')
    if git(root,'diff','--name-only','-z','HEAD','--','catalogues')!=MANIFEST.encode()+b'\0' or git(root,'ls-files','--others','--exclude-standard','-z','--','catalogues'):
        raise ValueError('unexpected retained classification diff')
    print('::warning title=Classification retained::'+'; '.join(k+': '+errors[k] for k in failed_keys)+'; classification checked '+prior['checkedUtc']+'; independent tax refresh only',flush=True)
    return out

if __name__=='__main__':
    if os.environ.get('GITHUB_ACTIONS')!='true':raise SystemExit('Only in disposable GitHub Actions checkout')
    recover(ROOT)
