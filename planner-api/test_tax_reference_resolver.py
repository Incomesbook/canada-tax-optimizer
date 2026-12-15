import unittest
import tax_reference_resolver as m
from tax_law_index import git_sha
class ResolverTests(unittest.TestCase):
    def setup_fixture(self):
        raw=('<Database><Statutes>'+''.join(f'<Statute id="{i}"><Language>en</Language><ChapterNumber>{a}</ChapterNumber><ShortTitle>Act {a}</ShortTitle><Relationships><Relationship rid="r"/></Relationships></Statute>' for i,a in enumerate(m.CORE_ACTS))+'</Statutes><Regulations><Regulation id="r"><Language>en</Language><AlphaNumber>SOR/83-96</AlphaNumber><ShortTitle>Regulation</ShortTitle></Regulation></Regulations></Database>').encode()
        paths=["eng/acts/I-3.3.xml","eng/regulations/SOR-83-96.xml","annual-statutes-lois-annuelles/en/2024/2024-c15_E.xml"]
        t={"truncated":False,"tree":[{"type":"blob","path":p,"sha":"a"*40,"size":1} for p in paths]+[{"type":"blob","path":"lookup/lookupfull.xml","sha":git_sha(raw),"size":len(raw)}]}
        return raw,t
    def run_fixture(self,rows,mutate=None):
        raw,t=self.setup_fixture()
        if mutate:mutate(t)
        return m.resolve(rows,t,raw,"b"*40)
    def row(self,t,k,n=1):return {"type":t,"link":k,"occurrences":n}
    def test_typed_exact(self):
        r=self.run_fixture([self.row("act","I-3.3"),self.row("regulation","SOR-83-96")])
        self.assertEqual(r["counts"],{"pinned_xml":2})
        self.assertEqual(r["targets"][1]["lookup_candidates"][0]["id"],"r")
        self.assertEqual(len(r["core_act_regulation_relationships"]),5)
    def test_wrong_type_not_inferred(self):
        self.assertEqual(self.run_fixture([self.row("regulation","I-3.3")])["counts"],{"unresolved":1})
    def test_annual_case(self):
        self.assertEqual(self.run_fixture([self.row("unknown","2024_15")])["counts"],{"pinned_annual_candidate":1})
    def test_missing_annual(self):
        self.assertEqual(self.run_fixture([self.row("unknown","2026_25")])["counts"],{"official_index_only":1})
    def test_const_and_gazette(self):
        self.assertEqual(self.run_fixture([self.row("act","const"),self.row("other","gazette")])["counts"],{"official_index_only":2})
    def test_unknown_and_traversal(self):
        self.assertEqual(self.run_fixture([self.row("unknown","bogus"),self.row("act","../x")])["counts"],{"unresolved":2})
    def test_duplicate(self):
        x=self.row("act","I-3.3")
        with self.assertRaises(ValueError):self.run_fixture([x,x])
    def test_truncated(self):
        with self.assertRaises(ValueError):self.run_fixture([],lambda t:t.update(truncated=True))
    def test_lookup_hash(self):
        with self.assertRaises(ValueError):self.run_fixture([],lambda t:t["tree"][-1].update(sha="c"*40))
    def test_no_activation(self):
        r=self.run_fixture([self.row("act","I-3.3",4)])
        self.assertEqual(r["input_occurrences"],4);self.assertFalse(r["production_eligible"]);self.assertEqual(r["semantic_rules_reviewed"],0)
if __name__=="__main__":unittest.main()
