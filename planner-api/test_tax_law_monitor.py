import copy
import unittest
from unittest.mock import patch
import tax_law_monitor as m

def snap():
    return {"schema": "federal-tax-source-observation/v1", "repository": m.UPSTREAM,
            "commit": "a" * 40, "entries": {p: {"sha": "b" * 40, "size": 1} for p in m.PATHS}}

class MonitorTests(unittest.TestCase):
    def test_no_change(self):
        self.assertFalse(m.compare(snap(), snap())["review_required"])
    def test_unrelated_commit_not_a_change(self):
        b = snap(); b["commit"] = "c" * 40
        self.assertFalse(m.compare(snap(), b)["review_required"])
    def test_changed_hash(self):
        b = snap(); b["entries"][m.PATHS[0]]["sha"] = "d" * 40
        self.assertEqual(m.compare(snap(), b)["differences"][0]["kind"], "changed")
    def test_changed_size(self):
        b = snap(); b["entries"][m.PATHS[0]]["size"] = 2
        self.assertTrue(m.compare(snap(), b)["review_required"])
    def test_missing_document(self):
        b = snap(); del b["entries"][m.PATHS[0]]
        self.assertEqual(m.compare(snap(), b)["differences"][0]["kind"], "missing")
    def test_incomplete_baseline(self):
        b = snap(); del b["entries"][m.PATHS[0]]
        with self.assertRaises(ValueError): m.compare(b, snap())
    def test_wrong_repo(self):
        b = snap(); b["repository"] = "other"
        with self.assertRaises(ValueError): m.compare(snap(), b)
    def test_invalid_entry(self):
        b = snap(); b["entries"][m.PATHS[0]]["sha"] = "bad"
        with self.assertRaises(ValueError): m.compare(snap(), b)
    def test_unexpected_entry(self):
        b = snap(); b["entries"]["extra"] = {"sha":"a"*40,"size":1}
        with self.assertRaises(ValueError): m.compare(snap(), b)
    def test_truncated_tree(self):
        with patch.object(m, "gh_json", side_effect=[{"sha":"a"*40},{"truncated":True,"tree":[]}]):
            with self.assertRaises(ValueError): m.get_snapshot()
    def test_duplicate_tree_entry(self):
        e={"path":m.PATHS[0],"type":"blob","sha":"b"*40,"size":1}
        with patch.object(m, "gh_json", side_effect=[{"sha":"a"*40},{"truncated":False,"tree":[e,e]}]):
            with self.assertRaises(ValueError): m.get_snapshot()
    def test_read_failure(self):
        with patch.object(m,"gh_json",side_effect=RuntimeError("read failure")):
            with self.assertRaises(RuntimeError): m.get_snapshot()
    def test_never_activates(self):
        r=m.compare(snap(),snap())
        self.assertFalse(r["rule_activation"]);self.assertFalse(r["tax_completeness"])

if __name__=="__main__": unittest.main()
