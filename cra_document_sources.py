"""CRA document indexes and source-scoped document cross-references.

Document numbers are not taxpayer, legal-form or eligibility codes.
This processor runs in the existing public GitHub refresh workflow.
"""
import datetime as dt
import hashlib
import json
import re
from html.parser import HTMLParser
from urllib.parse import urljoin, urlsplit
from refresh_catalogues import DATA, download, put, sha

ROOT = "https://www.canada.ca/en/revenue-agency/services/forms-publications/"
INDEXES = {
    "CRA-FORMS": ROOT + "forms.html",
    "CRA-PUBLICATIONS": ROOT + "publications.html",
}
MIN_COUNTS = {"CRA-FORMS": 1200, "CRA-PUBLICATIONS": 1000}


class IndexParser(HTMLParser):
    """Keep tables and link targets, including rows hidden by client pagination."""
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.tables = []
        self.depth = 0
        self.table = None
        self.row = None
        self.cell = None

    def handle_starttag(self, tag, attrs):
        if tag == "table":
            self.depth += 1
            if self.depth == 1:
                self.table = []
        elif self.depth == 1:
            if tag == "tr":
                self.row = []
            elif tag in ("td", "th") and self.row is not None:
                self.cell = {"text": [], "links": []}
            elif tag == "a" and self.cell is not None:
                href = dict(attrs).get("href")
                if href:
                    self.cell["links"].append(href)

    def handle_data(self, data):
        if self.cell is not None:
            self.cell["text"].append(data)

    def handle_endtag(self, tag):
        if self.depth == 1:
            if tag in ("td", "th") and self.cell is not None:
                self.cell["text"] = " ".join("".join(self.cell["text"]).split())
                self.row.append(self.cell)
                self.cell = None
            elif tag == "tr" and self.row is not None:
                if self.row:
                    self.table.append(self.row)
                self.row = None
            elif tag == "table":
                self.tables.append(self.table)
                self.table = None
        if tag == "table" and self.depth:
            self.depth -= 1


def parse_index(raw, kind, minimum=None):
    url = INDEXES[kind]
    folder = "forms" if kind == "CRA-FORMS" else "publications"
    parser = IndexParser()
    parser.feed(raw.decode("utf-8-sig"))
    parser.close()
    matches = [t for t in parser.tables if t and
               [c["text"].casefold() for c in t[0][:3]] == ["number", "title", "last update"]]
    if len(matches) != 1 or parser.depth:
        raise ValueError("document index table missing, ambiguous or incomplete")
    rows, seen = [], set()
    for cells in matches[0][1:]:
        if len(cells) < 3:
            raise ValueError("incomplete document row")
        code, title, updated = [c["text"] for c in cells[:3]]
        if not code or not title or len(cells[0]["links"]) != 1:
            raise ValueError("document row lacks identity or unique link")
        if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9 ._()/–-]{0,99}", code):
            raise ValueError("unexpected document number: " + repr(code))
        dt.date.fromisoformat(updated)
        target = urljoin(url, cells[0]["links"][0])
        q = urlsplit(target)
        if (q.scheme != "https" or q.netloc != "www.canada.ca" or
                not q.path.startswith(urlsplit(ROOT).path) or
                not q.path.endswith(".html")):
            raise ValueError("unexpected document URL: " + target)
        key = code.casefold()
        if key in seen:
            raise ValueError("duplicate document number: " + code)
        seen.add(key)
        rows.append({"namespace": "CRA:DOCUMENT:" + folder.upper(),
                     "code": code, "title": title, "source": target,
                     "lastUpdated": updated, "documentKind": "form" if folder == "forms" else "publication",
                     "archived": bool(re.search(r"\bARCHIVED\b", title, re.I)),
                     "scope": "document-index; not filing eligibility"})
    if len(rows) < (MIN_COUNTS[kind] if minimum is None else minimum):
        raise ValueError("incomplete document index")
    return sorted(rows, key=lambda r: r["code"].casefold())


def document_index(kind):
    url = INDEXES[kind]
    raw = download(url)
    rows = parse_index(raw, kind)
    name = kind.lower() + ".json"
    old = DATA / name
    if old.exists():
        previous = json.loads(old.read_text(encoding="utf-8"))["rows"]
        removed = {r["code"].casefold() for r in previous} - {r["code"].casefold() for r in rows}
        if removed:
            raise ValueError("document numbers removed; review before replacing: " + ", ".join(sorted(removed)[:20]))
    return {"kind": kind, "count": len(rows), "source": url,
            "sourceSha256": sha(raw), "archivedCount": sum(r["archived"] for r in rows),
            "data": put(name, {"kind": kind, "source": url, "rows": rows})}


# Only explicit source namespaces, not guesses based on title similarity.
# Generic T1 is a family (province-specific returns have their own numbers).
NAMESPACE_DOCUMENTS = {
    "CRA:T2": ("T2",),
    "CRA:T3": ("T3RET",),
    "CRA:T4": ("T4",),
    "CRA:T5013": ("T5013",),
    "CRA:RC4018": ("RC4018",),
    "CRA:RC4657": ("RC4657",),
}
SOURCE_DOCUMENTS = {"GIFI": ("RC4088", "T1178"), "T2-PE-FIELDS": ("T2SCH5",)}
DOCS_NAMESPACE = "CRA:DOCUMENT:REFERENCE"
# CRA uses different spellings in XML specifications and the document register.
# These are scoped, verified aliases, not generic punctuation-stripping guesses.
FORM_ALIASES = {
    "T5013-FIN": ("T5013FIN", "Partnership Financial Return"),
    "T4ANR": ("T4A-NR", "Statement of Fees, Commissions, or Other Amounts Paid to Non-Residents for Services Rendered in Canada"),
}


def explicit_documents(kind, row):
    result = set(SOURCE_DOCUMENTS.get(kind, ()))
    ns = row.get("namespace", "")
    for prefix, ids in NAMESPACE_DOCUMENTS.items():
        if ns == prefix or ns.startswith(prefix + ":"):
            result.update(ids)
    form = row.get("form")
    if isinstance(form, str) and form:
        result.add(form)
    return result


def project_links(sources, documents):
    docs = {}
    for r in documents:
        if not r["archived"]:
            docs.setdefault(r["code"].casefold(), []).append(r)
    groups, unresolved = {}, set()
    for kind, data in sources.items():
        for row in data.get("rows", []):
            ns = row.get("namespace", "")
            for code in explicit_documents(kind, row):
                hits = docs.get(code.casefold(), [])
                alias = FORM_ALIASES.get(code) if kind == "CRA-HTML-SPECS" else None
                if not hits and alias:
                    hits = [d for d in docs.get(alias[0].casefold(), [])
                            if d["title"].casefold() == alias[1].casefold()]
                if len(hits) != 1:
                    unresolved.add((kind, ns, code))
                    continue
                doc = hits[0]
                key = (kind, ns, doc["code"])
                if key not in groups:
                    groups[key] = {
                        "namespace": DOCS_NAMESPACE,
                        "code": doc["code"], "title": doc["title"], "source": doc["source"],
                        "table": kind + "|" + ns, "sourceKind": kind, "sourceNamespace": ns,
                        "documentKind": doc["documentKind"], "lastUpdated": doc["lastUpdated"],
                        "relationship": "source-document-reference",
                        "scope": "related source document only; not required filing or tax eligibility",
                        "matchedRows": 0,
                    }
                groups[key]["matchedRows"] += 1
    return [groups[k] for k in sorted(groups)], sorted(unresolved)


def document_links(manifest_sources):
    """Read and verify the same immutable data that the workflow will publish."""
    from refresh_catalogues import ROOT as REPO
    def load(k):
        meta = manifest_sources[k]["data"]
        raw = (REPO / meta["path"]).read_bytes()
        if len(raw) != meta["bytes"] or sha(raw) != meta["sha256"]:
            raise ValueError("source changed during projection: " + k)
        data = json.loads(raw)
        if data.get("kind") != k or len(data["rows"]) != manifest_sources[k]["count"]:
            raise ValueError("source identity/count: " + k)
        return data
    documents = [r for k in INDEXES for r in load(k)["rows"]]
    sources = {k: load(k) for k, m in manifest_sources.items()
               if "data" in m and k not in INDEXES and k != "CRA-DOCUMENT-LINKS"}
    rows, unresolved = project_links(sources, documents)
    if not rows:
        raise ValueError("empty document projection")
    kind = "CRA-DOCUMENT-LINKS"
    data = {"kind": kind, "source": INDEXES["CRA-FORMS"], "rows": rows,
            "unresolved": [list(x) for x in unresolved],
            "scope": "source references only; not filing requirements"}
    fingerprint = hashlib.sha256(json.dumps(
        {k: manifest_sources[k]["data"]["sha256"] for k in sorted(set(sources) | set(INDEXES))},
        sort_keys=True).encode()).hexdigest()
    return {"kind": kind, "count": len(rows), "source": INDEXES["CRA-FORMS"],
            "sourceSha256": fingerprint, "unresolvedCount": len(unresolved),
            "data": put("cra-document-links.json", data)}
