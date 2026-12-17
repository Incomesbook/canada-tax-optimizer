"""Read-only loopback relay of the canonical GitHub action map; no status writes."""
import argparse, datetime, hashlib, json, os, pathlib, re, subprocess, threading, urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

ROOT=pathlib.Path(__file__).resolve().parent.parent
REPO="Incomesbook/canada-tax-optimizer"
MAP="planner-api/tax-research-backlog.json"
REG="planner-api/project-source-registry.json"
MAX_BYTES=8*1024*1024
def utc(): return datetime.datetime.now(datetime.timezone.utc).isoformat()
def head(gh):
    env={**os.environ,"GH_PROMPT_DISABLED":"1","GIT_TERMINAL_PROMPT":"0"}
    r=subprocess.run([gh,"api",f"repos/{REPO}/git/ref/heads/main","--jq",".object.sha"],capture_output=True,text=True,encoding="utf-8",errors="replace",timeout=20,env=env,check=True,creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0)
    return r.stdout.strip()
def download(sha,path):
    if not re.fullmatch(r"[0-9a-f]{40}",sha) or path not in (MAP,REG): raise ValueError("invalid source")
    req=urllib.request.Request(f"https://raw.githubusercontent.com/{REPO}/{sha}/{path}",headers={"User-Agent":"ActionMapRelay/1","Accept":"application/json"})
    with urllib.request.urlopen(req,timeout=20) as r:
        raw=r.read(MAX_BYTES+1)
    if len(raw)>MAX_BYTES: raise ValueError("source too large")
    return raw
def validate(raw):
    obj=json.loads(raw); c=obj["project_coordination"]; actions=c["master_actions"]
    if not isinstance(obj.get("MAIN_OBJECTIVE"),str) or not actions: raise ValueError("map schema")
    seen=set()
    def walk(n,parent=""):
        x=n["number"]
        if not re.fullmatch(r"\d+(?:\.\d+)*",x) or x in seen or (parent and x.rsplit(".",1)[0]!=parent): raise ValueError("map identity")
        seen.add(x)
        if "children" in n:
            if not n["children"]: raise ValueError("empty group")
            for k in n["children"]: walk(k,x)
        elif n.get("status") not in ("verified","partial","open","deferred") or not n.get("evidence_or_acceptance"): raise ValueError("leaf")
    for a in actions: walk(a)
    if not set(c.get("current_work",{}).get("active",[]))<=seen: raise ValueError("active ID")
    return obj
class State:
    def __init__(self,head_fn,fetch_fn):
        self.lock=threading.Lock();self.head_fn=head_fn;self.fetch_fn=fetch_fn
        self.raw=None;self.registry=None;self.commit=None;self.checked=None;self.fetched=None;self.error=None
    def refresh(self):
        try:
            sha=self.head_fn()
            if not re.fullmatch(r"[0-9a-f]{40}",sha): raise ValueError("invalid head")
            with self.lock: changed=sha!=self.commit
            if changed:
                raw=self.fetch_fn(sha,MAP);validate(raw)
                registry=self.fetch_fn(sha,REG)
                if not isinstance(json.loads(registry).get("categories"),list): raise ValueError("source registry")
                with self.lock:
                    self.raw=raw;self.registry=registry;self.commit=sha;self.fetched=utc()
            with self.lock: self.checked=utc();self.error=None
        except Exception as e:
            with self.lock: self.checked=utc();self.error=type(e).__name__
    def snapshot(self):
        with self.lock:
            return self.raw,self.registry,{"commit":self.commit,"checked_at":self.checked,"fetched_at":self.fetched,"error":self.error,"stale":bool(self.error or self.raw is None),"sha256":hashlib.sha256(self.raw).hexdigest() if self.raw else None}
def handler(state):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self,*a): pass
        def do_GET(self):
            if self.headers.get("Host","").split(":")[0] not in ("127.0.0.1","localhost"):
                self.send_error(403);return
            p=urlsplit(self.path).path
            raw,registry,meta=state.snapshot()
            if p=="/api/health":
                body=json.dumps(meta).encode();typ="application/json"
            elif p=="/api/map" or p=="/api/sources":
                body=raw if p=="/api/map" else registry;typ="application/json"
                if body is None: self.send_error(503,"No verified GitHub snapshot");return
            elif p in ("/","/action-map.html"):
                body=(ROOT/"action-map.html").read_bytes();typ="text/html; charset=utf-8"
            elif p=="/planner-api/action-map-live.js":
                body=(ROOT/"planner-api/action-map-live.js").read_bytes();typ="application/javascript; charset=utf-8"
            else:
                self.send_error(404);return
            self.send_response(200);self.send_header("Content-Type",typ);self.send_header("Content-Length",str(len(body)))
            self.send_header("Cache-Control","no-store");self.send_header("X-Content-Type-Options","nosniff");self.send_header("Referrer-Policy","no-referrer")
            self.send_header("X-Map-Commit",meta["commit"] or "");self.send_header("X-Map-Checked",meta["checked_at"] or "");self.send_header("X-Map-Stale","1" if meta["stale"] else "0")
            self.end_headers();self.wfile.write(body)
        def do_POST(self): self.send_error(405)
    return Handler
def main():
    parser=argparse.ArgumentParser();parser.add_argument("--port",type=int,default=8997);parser.add_argument("--interval",type=int,default=60);parser.add_argument("--gh",default="gh")
    a=parser.parse_args()
    if not 30<=a.interval<=3600: parser.error("interval 30..3600")
    state=State(lambda:head(a.gh),download)
    server=ThreadingHTTPServer(("127.0.0.1",a.port),handler(state))
    stop=threading.Event()
    def worker():
        while not stop.is_set():
            state.refresh()
            stop.wait(a.interval)
    threading.Thread(target=worker,daemon=True).start()
    try: server.serve_forever()
    finally: stop.set();server.server_close()
if __name__=="__main__": main()
