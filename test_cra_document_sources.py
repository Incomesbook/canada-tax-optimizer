import unittest
from cra_document_sources import parse_index, project_links, INDEXES


def page(rows):
    cells = "".join(
        f'<tr><td><a href="{url}">{code}</a></td><td>{name}</td><td>{date}</td></tr>'
        for code, name, url, date in rows)
    return ("<html><table><thead><tr><th>Number</th><th>Title</th>"
            "<th>Last update</th></tr></thead><tbody>" + cells +
            "</tbody></table></html>").encode()


class DocumentProcessorTests(unittest.TestCase):
    def test_parse_and_preserve_code_and_title(self):
        root = "/en/revenue-agency/services/forms-publications/"
        rows = parse_index(page([
            ("T2", "Corporation Income Tax Return", root+"forms/t2.html", "2026-10-14"),
            ("TD1", "Personal Tax Credits Return", root+"td1-personal-tax-credits-returns/td1.html", "2026-12-08"),
            ("T99", "ARCHIVED — Test &amp; history", root+"forms/t99.html", "2020-01-01"),
        ]), "CRA-FORMS", 3)
        self.assertEqual(len(rows), 3)
        self.assertEqual(rows[0]["code"], "T2")
        self.assertEqual(rows[1]["title"], "ARCHIVED — Test & history")
        self.assertTrue(rows[1]["archived"])
        self.assertEqual(rows[2]["documentKind"], "form")

    def test_reject_truncated_duplicate_and_unofficial(self):
        a = ("T2", "Corporation Income Tax Return",
             "/en/revenue-agency/services/forms-publications/forms/t2.html", "2026-10-14")
        for rows, minimum in [([a], 2), ([a, a], 1),
                              ([("T2", "Tax", "https://example.com/t2.html", "2026-10-14")], 1),
                              ([("T2", "Tax", a[2], "not-a-date")], 1)]:
            with self.subTest(rows=rows):
                with self.assertRaises(ValueError):
                    parse_index(page(rows), "CRA-FORMS", minimum)

    def test_projection_separate_contexts_and_no_guessing(self):
        docs = [
            {"code": "T2", "title": "Corporation Income Tax Return", "source": INDEXES["CRA-FORMS"], "lastUpdated": "2026-10-14", "documentKind": "form", "archived": False},
            {"code": "T4", "title": "Statement of Remuneration Paid", "source": INDEXES["CRA-FORMS"], "lastUpdated": "2026-10-14", "documentKind": "form", "archived": True},
        ]
        data = {
            "T2": {"rows": [{"namespace": "CRA:T2:040", "code": "1", "title": "a"},
                            {"namespace": "CRA:T2:040", "code": "2", "title": "b"}]},
            "T4": {"rows": [{"namespace": "CRA:T4:29", "code": "11", "title": "a"}]},
            "OTHER": {"rows": [{"namespace": "X", "code": "T2", "title": "Corporation Income Tax Return"}]},
        }
        rows, unresolved = project_links(data, docs)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["matchedRows"], 2)
        self.assertEqual(rows[0]["sourceNamespace"], "CRA:T2:040")
        self.assertIn(("T4", "CRA:T4:29", "T4"), unresolved)
        self.assertIn("not required filing", rows[0]["scope"])


if __name__ == "__main__":
    unittest.main()
