import unittest
import json
import hashlib
from unittest.mock import patch
import tax_law_index as m

RAW=b'<Statute xmlns:l="http://justice.gc.ca/lims" l:id="root"><Section l:id="s"><Label>1</Label><Subsection l:id="sub"><Label>(1)</Label><Text>A <XRefExternal reference-type="act" link="I-3.3">law</XRefExternal> B.</Text><DefinitionRef>term</DefinitionRef></Subsection></Section><Section l:id="s2"><Label>2</Label><Text>Other</Text></Section></Statute>'

class IndexTests(unittest.TestCase):
    def index(self,raw=RAW):
        rows=[]
        r=m.index_xml(raw,"fixture",rows.append)
        return r,rows
    def test_all_elements(self):
        r,rows=self.index()
        self.assertEqual(r["element_count"],len(rows))
        self.assertEqual(set(x["ordinal"] for x in rows),set(range(1,len(rows)+1)))
        self.assertEqual(r["section_count"],2)
        self.assertEqual(r["semantic_rules_reviewed"],0)
        self.assertFalse(r["semantic_coverage_complete"])
    def test_deterministic(self):
        self.assertEqual(self.index(),self.index())
    def test_raw_identity(self):
        r,_=self.index()
        self.assertEqual(r["raw_sha256"],hashlib.sha256(RAW).hexdigest())
        self.assertEqual(r["git_blob_sha"],m.git_sha(RAW))
    def test_text_and_tail_impact(self):
        a,_=self.index()
        for raw in (RAW.replace(b'A ',b'X '),RAW.replace(b' B.',b' C.')):
            b,_=self.index(raw)
            self.assertNotEqual(a["structural_sha256"],b["structural_sha256"])
            self.assertNotEqual(a["sections"][0]["sha256"],b["sections"][0]["sha256"])
            self.assertEqual(a["sections"][1]["sha256"],b["sections"][1]["sha256"])
    def test_attribute_impact(self):
        a,_=self.index();b,_=self.index(RAW.replace(b'link="I-3.3"',b'link="E-15"'))
        self.assertNotEqual(a["structural_sha256"],b["structural_sha256"])
    def test_refs_and_owner(self):
        r,rows=self.index()
        refs=[x for x in rows if x.get("reference_candidate")]
        self.assertEqual(len(refs),2)
        self.assertEqual(r["link_targets"],[{"reference_type":"act","link":"I-3.3","occurrences":1}])
        owner=next(x["ordinal"] for x in rows if x["id"]=="sub")
        self.assertTrue(all(x["owner"]==owner and x["reference_status"]=="unreviewed" for x in refs))
    def test_duplicate_ids_not_dropped(self):
        r,rows=self.index(RAW.replace(b'l:id="s2"',b'l:id="s"'))
        self.assertEqual(r["duplicate_ids"],{"s":2})
        self.assertEqual(r["section_count"],2)
    def test_entity_rejected(self):
        with self.assertRaises(ValueError): self.index(b'<!DOCTYPE Statute [<!ENTITY a "x">]><Statute>&a;</Statute>')
    def test_wrong_root(self):
        with self.assertRaises(ValueError): self.index(b'<html/>')
    def test_invalid_blob_metadata(self):
        with self.assertRaises(ValueError): m.fetch_blob({"sha":"bad","size":1})
    def test_pinned_blob_integrity(self):
        import base64,subprocess
        h=m.git_sha(RAW)
        response={"encoding":"base64","sha":h,"size":len(RAW),"content":base64.b64encode(RAW).decode()}
        with patch.object(m.subprocess,"run",return_value=subprocess.CompletedProcess([],0,json.dumps(response).encode(),b"")):
            self.assertEqual(m.fetch_blob({"sha":h,"size":len(RAW)}),RAW)
        response["content"]=base64.b64encode(b"x"*len(RAW)).decode()
        with patch.object(m.subprocess,"run",return_value=subprocess.CompletedProcess([],0,json.dumps(response).encode(),b"")):
            with self.assertRaises(ValueError):m.fetch_blob({"sha":h,"size":len(RAW)})
if __name__=="__main__":unittest.main()
