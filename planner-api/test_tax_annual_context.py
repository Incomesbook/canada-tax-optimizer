import unittest
from tax_law_index import git_sha
import tax_annual_context as m
RAW=b'<Bill><Chapter>15 2024</Chapter><ShortTitle>Test act</ShortTitle><Section><Label>1</Label><Text>Income Tax Act applies to taxation years</Text><Section><Label>1</Label><Text>Embedded</Text></Section></Section><Section><Label>2</Label><Text>No keywords</Text></Section></Bill>'
ORIGIN=b'<Statute xmlns:l="http://justice.gc.ca/lims"><Section l:id="a"><Label>2</Label><Text><XRefExternal link="2024_15">2024 chapter 15</XRefExternal><XRefExternal reference-type="act" link="const">Constitution</XRefExternal></Text></Section></Statute>'
def doc(raw):return {"path":"fixture.xml","sha":git_sha(raw),"size":len(raw)}
class Tests(unittest.TestCase):
    def test_annual_identity_and_all_sections(self):
        r=m.annual(RAW,{"link":"2024_15","document":doc(RAW)})
        self.assertEqual(len(r["sections"]),3);self.assertEqual(r["sections"][1]["section_ancestors"][0]["ordinal"],r["sections"][0]["ordinal"])
        self.assertTrue(r["sections"][0]["explicit_core_mentions"]);self.assertEqual(r["sections"][2]["disposition"],"unreviewed");self.assertFalse(r["production_eligible"])
    def test_wrong_chapter(self):
        with self.assertRaises(ValueError):m.annual(RAW,{"link":"2024_17","document":doc(RAW)})
    def test_wrong_blob(self):
        with self.assertRaises(ValueError):m.annual(RAW+b" ",{"link":"2024_15","document":doc(RAW)})
    def test_origin_exact_type_and_ordinal(self):
        rows=m.origin(ORIGIN,doc(ORIGIN),{("unknown","2024_15"),("act","const")})
        self.assertEqual(len(rows),2);self.assertEqual(rows[0]["section"]["id"],"a")
        self.assertEqual(len({x["reference"]["ordinal"] for x in rows}),2)
        self.assertEqual(m.origin(ORIGIN,doc(ORIGIN),{("act","2024_15")}),[])
    def test_deterministic(self):
        self.assertEqual(m.annual(RAW,{"link":"2024_15","document":doc(RAW)}),m.annual(RAW,{"link":"2024_15","document":doc(RAW)}))
    def test_entity_rejected(self):
        with self.assertRaises(ValueError):m.parse(b'<!DOCTYPE Bill [<!ENTITY x "y">]><Bill>&x;</Bill>')
if __name__=="__main__":unittest.main()
