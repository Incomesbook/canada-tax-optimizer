import importlib.util,json,pathlib,unittest,threading,urllib.request,urllib.error
p=pathlib.Path(__file__).with_name("action-map-relay.py")
spec=importlib.util.spec_from_file_location("relay",p);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
def blob(status="open"):
 return json.dumps({"MAIN_OBJECTIVE":"test","project_coordination":{"master_actions":[{"number":"1","children":[{"number":"1.1","status":status,"evidence_or_acceptance":"test"}]}],"current_work":{"active":["1.1"]}}}).encode()
class Relay(unittest.TestCase):
 def test_head_runs_without_console_on_windows(self):
  from unittest.mock import patch
  from types import SimpleNamespace
  with patch.object(m.subprocess,"run",return_value=SimpleNamespace(stdout="a"*40+"\n")) as call:
   self.assertEqual(m.head("gh"),"a"*40)
   self.assertEqual(call.call_args.kwargs["creationflags"],m.subprocess.CREATE_NO_WINDOW if m.os.name=="nt" else 0)
   self.assertTrue(call.call_args.kwargs["check"])
   self.assertEqual(call.call_args.kwargs["env"]["GH_PROMPT_DISABLED"],"1")
 def test_replace_retain(self):
  h=["a"*40];calls=[]
  def fetch(s,p):
   calls.append((s,p));return b'{"categories":[]}' if p==m.REG else blob("verified" if s[0]=="b" else "open")
  x=m.State(lambda:h[0],fetch);x.refresh();first=x.snapshot();self.assertFalse(first[2]["stale"]);self.assertEqual(len(calls),2)
  x.refresh();self.assertEqual(len(calls),2)
  h[0]="b"*40;x.refresh();self.assertEqual(x.snapshot()[0],blob("verified"))
  h[0]="invalid";x.refresh();self.assertEqual(x.snapshot()[0],blob("verified"));self.assertTrue(x.snapshot()[2]["stale"]);self.assertEqual(x.snapshot()[2]["commit"],"b"*40)
 def test_invalid(self):
  with self.assertRaises(ValueError): m.validate(blob("fake"))
 def test_read_only(self):
  x=m.State(lambda:"a"*40,lambda s,p:b'{"categories":[]}' if p==m.REG else blob());x.refresh()
  server=m.ThreadingHTTPServer(("127.0.0.1",0),m.handler(x));t=threading.Thread(target=server.serve_forever,daemon=True);t.start()
  base=f"http://127.0.0.1:{server.server_port}"
  try:
   with urllib.request.urlopen(base+"/api/map") as r:self.assertEqual(r.read(),blob());self.assertEqual(r.headers["X-Map-Commit"],"a"*40)
   for path in ("/.git/config","/planner-api/tax-research-backlog.json"):
    with self.assertRaises(urllib.error.HTTPError) as e:urllib.request.urlopen(base+path)
    self.assertEqual(e.exception.code,404)
   with self.assertRaises(urllib.error.HTTPError) as e:urllib.request.urlopen(urllib.request.Request(base+"/api/map",data=b"x"))
   self.assertEqual(e.exception.code,405)
  finally:server.shutdown();server.server_close();t.join()
if __name__=="__main__":unittest.main()
