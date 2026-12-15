"""Resolve publisher link identifiers to pinned English document locators only."""
import argparse
import collections
import hashlib
import json
import pathlib
import re
import xml.etree.ElementTree as ET
from tax_law_index import fetch_blob, git_sha, sha, REPO, HEX40
from tax_law_monitor import gh_json

CORE_ACTS=("C-8","E-5.6","E-14.1","E-15","I-3.3")
ANNUAL=re.compile(r"^([0-9]{4})_([1-9][0-9]*)$")
def reg_name(s):
    return s.replace(" ","_").replace("/","-")
def catalogue(raw):
    if re.search(br"<!\s*ENTITY\b",raw,re.I):raise ValueError("entity declaration")
    root=ET.fromstring(raw)
    if root.tag!="Database":raise ValueError("lookup root")
    by_id={};by_key=collections.defaultdict(list)
    for kind,tag,key in (("act","Statutes/Statute","ChapterNumber"),("regulation","Regulations/Regulation","AlphaNumber")):
        for e in root.findall("./"+tag):
            if e.findtext("Language")!="en":continue
            ident=e.get("id");number=e.findtext(key)
            if not ident or ident in by_id or not number:raise ValueError("invalid lookup identity")
            row={"id":ident,"type":kind,"number":number,"title":e.findtext("ShortTitle"),"consolidation_date":e.findtext("LastConsolidationDate"),"consolidate_flag":e.findtext("ConsolidateFlag"),"related_regulation_ids":[x.get("rid") for x in e.findall("./Relationships/Relationship")]}
            by_id[ident]=row
            by_key[(kind,reg_name(number) if kind=="regulation" else number)].append(row)
    return by_id,by_key
def resolve(rows,tree,lookup_raw,commit):
    if not isinstance(commit,str) or not HEX40.fullmatch(commit):raise ValueError("invalid commit")
    if tree.get("truncated") is not False:raise ValueError("incomplete tree")
    paths={}
    for e in tree["tree"]:
        if e.get("type")!="blob":continue
        p=e["path"]
        if p in paths:raise ValueError("duplicate blob path")
        if not HEX40.fullmatch(e["sha"]) or type(e["size"]) is not int or e["size"]<0:raise ValueError("invalid tree metadata")
        paths[p]={"path":p,"sha":e["sha"],"size":e["size"]}
    if paths.get("lookup/lookupfull.xml",{}).get("sha")!=git_sha(lookup_raw):raise ValueError("lookup not pinned to tree")
    by_id,by_key=catalogue(lookup_raw)
    lower=collections.defaultdict(list)
    for p in paths:lower[p.lower()].append(p)
    seen=set();result=[]
    for r in rows:
        t,k,n=r["type"],r["link"],r["occurrences"]
        if (t,k) in seen or not isinstance(k,str) or type(n) is not int or n<=0:raise ValueError("duplicate or invalid target")
        seen.add((t,k))
        out={**r,"legal_semantics":"unreviewed","production_eligible":False}
        if t in ("act","regulation") and re.fullmatch(r"[A-Za-z0-9.,_-]+",k):
            p="eng/"+("acts/" if t=="act" else "regulations/")+k+".xml"
            if p in paths:out.update(status="pinned_xml",document=paths[p],lookup_candidates=by_key.get((t,k),[]))
            elif (t,k)==("act","const"):out.update(status="official_index_only",discovery_url="https://laws-lois.justice.gc.ca/eng/Const/",reason="Constitution corpus outside current XML path convention")
            else:out.update(status="unresolved",reason="no exact typed XML path")
        elif t=="unknown" and (a:=ANNUAL.fullmatch(k)):
            y,c=a.groups();stem=f"annual-statutes-lois-annuelles/en/{y}/{y}-c{c}_e.xml"
            matches=lower.get(stem,[])
            if len(matches)==1:out.update(status="pinned_annual_candidate",document=paths[matches[0]],reason="year/chapter locator; originating reference context and application provisions require review")
            elif len(matches)>1:out.update(status="unresolved",reason="ambiguous annual paths",candidate_paths=matches)
            else:out.update(status="official_index_only",discovery_url=f"https://laws-lois.justice.gc.ca/eng/annualstatutes/index{y}.html",reason="chapter not present in pinned XML tree; verify exact enacted chapter and commencement")
        elif (t,k)==("other","gazette"):
            out.update(status="official_index_only",discovery_url="https://gazette.gc.ca/resources-ressources/index-eng.html",reason="identify each issue, date, part and instrument in originating context")
        else:out.update(status="unresolved",reason="unsupported identifier type or syntax")
        result.append(out)
    # Independent publisher relationship inventory, including regulations not explicitly hyperlinked.
    relations=[]
    for k in CORE_ACTS:
        candidates=by_key.get(("act",k),[])
        if len(candidates)!=1:raise ValueError("core act lookup ambiguous/missing "+k)
        a=candidates[0]
        for rid in a["related_regulation_ids"]:
            q=by_id.get(rid)
            if not q or q["type"]!="regulation":
                relations.append({"parent_act":k,"regulation_id":rid,"status":"unresolved","legal_semantics":"unreviewed"});continue
            p="eng/regulations/"+reg_name(q["number"])+".xml"
            relations.append({"parent_act":k,"regulation":q,"document":paths.get(p),"status":"pinned_xml" if p in paths else "unresolved","legal_semantics":"unreviewed"})
    counts=collections.Counter(x["status"] for x in result)
    if len(result)!=len(rows) or sum(x["occurrences"] for x in result)!=sum(r["occurrences"] for r in rows):raise ValueError("target coverage mismatch")
    return {"schema":"tax-reference-locator-inventory/v1","source_repository":REPO,"source_commit":commit,"language":"eng","lookup_blob":paths["lookup/lookupfull.xml"],"lookup_sha256":sha(lookup_raw),"lookup_english_records":len(by_id),"input_targets":len(rows),"input_occurrences":sum(r["occurrences"] for r in rows),"counts":dict(counts),"targets":result,"core_act_regulation_relationships":relations,"semantic_rules_reviewed":0,"production_eligible":False,"limitations":["Locator matching is not legal relevance or tax applicability.","Annual chapter candidates require context and effective-date review.","Official index links are not exact document resolution.","Plain-text citations, recursively discovered dependencies, historical versions and regional law remain open."]}
def main():
    p=argparse.ArgumentParser();p.add_argument("--backlog",type=pathlib.Path,required=True);p.add_argument("--out",type=pathlib.Path,required=True);p.add_argument("--commit",required=True);a=p.parse_args()
    if not HEX40.fullmatch(a.commit):raise ValueError("invalid commit")
    b=json.loads(a.backlog.read_bytes());f=b["federal_structural_inventory"]
    if f["source_commit"]!=a.commit:raise ValueError("backlog snapshot mismatch")
    t=gh_json("repos/"+REPO+"/git/trees/"+a.commit+"?recursive=1")
    if t.get("truncated") is not False:raise ValueError("incomplete tree")
    e=[e for e in t["tree"] if e.get("path")=="lookup/lookupfull.xml" and e.get("type")=="blob"]
    if len(e)!=1:raise ValueError("lookup path")
    r=resolve(f["outside_link_target_inventory"],t,fetch_blob(e[0]),a.commit)
    data=(json.dumps(r,indent=2,ensure_ascii=True)+"\n").encode("ascii")
    with a.out.open("xb") as w:w.write(data)
    if a.out.read_bytes()!=data:raise ValueError("readback mismatch")
    print(json.dumps({"counts":r["counts"],"targets":r["input_targets"],"occurrences":r["input_occurrences"],"lookup_english_records":r["lookup_english_records"],"related_regulations":len(r["core_act_regulation_relationships"]),"relation_status":dict(collections.Counter(x["status"] for x in r["core_act_regulation_relationships"])),"sha256":sha(data)}))
if __name__=="__main__":main()
