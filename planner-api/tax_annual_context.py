"""Annual amendment evidence and exact originating link contexts; no tax rule activation."""
import argparse
import collections
import concurrent.futures
import json
import pathlib
import re
import xml.etree.ElementTree as ET
from tax_law_index import fetch_blob, sha, git_sha, dump, LIMS, MAX_BYTES

CORE_MENTION=re.compile(r"\b(?:Income Tax Act|Income Tax Regulations|Excise Tax Act|Canada Pension Plan|Employment Insurance Act|Excise Act, 2001)\b",re.I)
TIME_MARKER=re.compile(r"\b(?:comes? into force|applies? to|deemed to have come into force|taxation years?|fiscal periods?)\b",re.I)
def parse(raw):
    if len(raw)>MAX_BYTES or re.search(br"<!\s*ENTITY\b",raw,re.I):
        raise ValueError("unsafe XML")
    return ET.fromstring(raw)
def text(e):
    return " ".join(" ".join(e.itertext()).split())
def first(root,tag):
    e=next(root.iter(tag),None)
    return text(e) if e is not None else None
def nodes(root):
    """Preorder, with unique ordinal and ancestry (embedded section labels can repeat)."""
    seq=0
    def visit(e,ancestors):
        nonlocal seq
        seq+=1
        here={"ordinal":seq,"tag":e.tag,"label":e.findtext("Label"),"id":e.get(LIMS+"id"),"fid":e.get(LIMS+"fid")}
        yield e,here,ancestors
        for child in e:
            yield from visit(child,ancestors+[(e,here)])
    yield from visit(root,[])
def annual(raw,row):
    doc=row["document"]
    if git_sha(raw)!=doc["sha"] or len(raw)!=doc["size"]:raise ValueError("source integrity")
    root=parse(raw)
    link=row["link"]
    if link=="F-7.8":
        if root.tag!="Statute" or (first(root,"Chapter") or "").split()[0]!="F-7.8":raise ValueError("statute identity")
    else:
        year,chapter=link.split("_")
        if root.tag!="Bill" or first(root,"Chapter")!=chapter+" "+year:raise ValueError("annual chapter identity")
    sections=[];total=0
    for e,here,parents in nodes(root):
        total+=1
        if e.tag!="Section":continue
        txt=text(e)
        matches=sorted({m.group(0).lower() for m in CORE_MENTION.finditer(txt)})
        markers=len(TIME_MARKER.findall(txt))
        sections.append({**here,"section_ancestors":[h for p,h in parents if p.tag in ("Section","Part","Division","Subdivision")],
                         "section_sha256":sha(ET.tostring(e)),"explicit_core_mentions":matches,"temporal_marker_count":markers,
                         "disposition":"unreviewed"})
    if total!=sum(1 for _ in root.iter()):raise ValueError("element mismatch")
    return {"link":link,"document":doc,"raw_sha256":sha(raw),"root":root.tag,"chapter":first(root,"Chapter"),
            "short_title":first(root,"ShortTitle"),"bill":first(root,"BillNumber"),"elements":total,"sections":sections,
            "semantic_review_complete":False,"production_eligible":False}
def origin(raw,doc,keys):
    if git_sha(raw)!=doc["sha"] or len(raw)!=doc["size"]:raise ValueError("source integrity")
    root=parse(raw);out=[]
    for e,here,parents in nodes(root):
        link=e.get("link")
        key=(e.get("reference-type","unknown"),link)
        if key not in keys:continue
        owner=next(((p,h) for p,h in reversed(parents) if h["id"]),None)
        section=next((h for p,h in reversed(parents) if p.tag=="Section"),None)
        out.append({"source":doc["path"],"source_blob":doc["sha"],"type":key[0],"link":link,
                    "reference":here,"section":section,"nearest_identified_parent":owner[1] if owner else None,
                    "reference_sha256":sha(ET.tostring(e)),
                    "parent_context_sha256":sha(ET.tostring(parents[-1][0])) if parents else None,
                    "label_text":text(e)[:200],"reference_attributes":dict(e.attrib),"semantic_status":"unreviewed"})
    return out
def build(inv,baseline,evidence):
    if inv["source_commit"]!=baseline["commit"] or inv["source_repository"]!=baseline["repository"]:raise ValueError("snapshot mismatch")
    rows=[r for r in inv["targets"] if r["status"] in ("pinned_annual_candidate","official_index_only") or r["link"]=="F-7.8"]
    keys={(r["type"],r["link"]):r["occurrences"] for r in rows}
    if len(rows)!=len(keys):raise ValueError("duplicate key")
    pinned=[r for r in rows if "document" in r]
    official=[r for r in rows if r["status"]=="official_index_only"]
    evidence_keys={r["link"] for r in evidence["records"]}
    if evidence_keys!={r["link"] for r in official} or len(evidence_keys)!=len(evidence["records"]):raise ValueError("evidence coverage mismatch")
    def read_annual(r):return annual(fetch_blob(r["document"]),r)
    docs=[{"path":k,**v} for k,v in sorted(baseline["entries"].items()) if k.startswith("eng/")]
    if len(docs)!=6:raise ValueError("expected core English documents")
    def read_origin(d):return origin(fetch_blob(d),d,keys)
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as ex:
        annuals=list(ex.map(read_annual,pinned))
        occurrences=[r for group in ex.map(read_origin,docs) for r in group]
    got=collections.Counter((r["type"],r["link"]) for r in occurrences)
    if got!=keys:raise ValueError("origin count mismatch: "+str(got-collections.Counter(keys))+" missing "+str(collections.Counter(keys)-got))
    return {"schema":"tax-annual-context-inventory/v1","source_commit":inv["source_commit"],"source_inventory_sha256":sha(dump(inv)),
            "source_repository":inv["source_repository"],"language":"eng","source_records":len(rows),
            "annual_and_exception_documents":annuals,"origin_occurrences":occurrences,"official_evidence":evidence["records"],
            "semantic_review_complete":False,"production_eligible":False,
            "limitations":["Each section is unreviewed. Mentions and temporal keywords are navigation aids, never relevance exclusions.",
                           "Embedded sections are counted separately with ancestor locators; they are not necessarily standalone amending sections.",
                           "Royal assent identity is not commencement or taxation-year applicability.",
                           "Gazette issue and provision resolution still requires review. No new rules activated."]}
def main():
    p=argparse.ArgumentParser()
    for x in ("inventory","baseline","evidence","out"):p.add_argument("--"+x,type=pathlib.Path,required=True)
    a=p.parse_args()
    j=build(*(json.loads(x.read_bytes()) for x in (a.inventory,a.baseline,a.evidence)))
    raw=(json.dumps(j,ensure_ascii=True,indent=2)+"\n").encode("ascii")
    with a.out.open("xb") as f:f.write(raw)
    if a.out.read_bytes()!=raw:raise ValueError("readback mismatch")
    docs=j["annual_and_exception_documents"]
    print(json.dumps({"records":j["source_records"],"pinned_docs":len(docs),"elements":sum(r["elements"] for r in docs),"sections":sum(len(r["sections"]) for r in docs),"mention_candidates":sum(bool(s["explicit_core_mentions"]) for r in docs for s in r["sections"]),"origin_occurrences":len(j["origin_occurrences"]),"official_evidence":len(j["official_evidence"]),"bytes":len(raw),"sha256":sha(raw)}),flush=True)
if __name__=="__main__":main()
