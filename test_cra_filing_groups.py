import unittest
import cra_filing_groups as f


class FilingGroupsTests(unittest.TestCase):
    def inputs(self):
        docs = {}
        for _, _, code, kind, page, token, _, _ in f.RULES:
            if kind in ("form", "publication"):
                docs[(kind, code)] = {"documentKind": kind, "code": code,
                    "title": "Official " + code, "source": f.PAGES[page], "archived": False}
        pages = {p: ("<main>" + " | ".join(r[5] for r in f.RULES if r[4] == p) + "</main>").encode()
                 for p in f.PAGES}
        return list(docs.values()), pages

    def test_coverage_and_scoped_relationships(self):
        docs, pages = self.inputs()
        rows = f.build(docs, [{"code":"T2125","sourceKind":"T1-EFILE","sourceNamespace":"test"}], pages)
        ids = [i for v in f.PROFILES.values() for i in v] + f.REVIEW
        self.assertEqual(len(ids), 90)
        self.assertEqual(len(set(ids)), 90)
        self.assertEqual(len(rows), len(f.RULES))
        self.assertEqual(len({(r["namespace"],r["table"],r["code"]) for r in rows}), len(rows))
        self.assertTrue(all(r["applicability"] == "conditional-review" for r in rows))
        sole = {r["code"]:r for r in rows if r["profile"]=="sole"}
        self.assertEqual(sole["T2125"]["title"], "Official T2125")
        self.assertEqual(sole["T2125"]["fieldGroups"], [{"sourceKind":"T1-EFILE","sourceNamespace":"test"}])
        self.assertNotIn("T2",sole)
        self.assertNotIn("lf_registered_charity_legal_organization",f.PROFILES["corporation"])
        self.assertEqual(sole["RT"]["documentKind"],"program")
        self.assertEqual(sole["T1"]["documentKind"],"family")
        self.assertNotEqual(sole["T1"]["documentKind"],"form")

    def test_fail_closed_for_missing_evidence_archived_or_ambiguous(self):
        docs, pages = self.inputs()
        with self.assertRaises(ValueError): f.build(docs, [], {**pages,"sole":b"<main>changed</main>"})
        for r in docs:
            if r["code"] == "T2125": r["archived"] = True
        with self.assertRaises(ValueError): f.build(docs, [], pages)
        docs, pages = self.inputs()
        docs.append(next(r.copy() for r in docs if r["code"]=="T2125"))
        with self.assertRaises(ValueError): f.build(docs, [], pages)


if __name__ == "__main__":
    unittest.main()
