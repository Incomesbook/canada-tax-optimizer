"""Lossless structural accounting of pinned Justice Canada XML elements.

Generated records are locators and hashes, NOT interpreted tax rules.
The source blob remains the text authority. No external entities are loaded.
"""
import argparse
import base64
import collections
import gzip
import hashlib
import json
import pathlib
import re
import subprocess
import sys
import xml.etree.ElementTree as ET

REPO = "justicecanada/laws-lois-xml"
LIMS = "{http://justice.gc.ca/lims}"
XML = "{http://www.w3.org/XML/1998/namespace}"
HEX40 = re.compile(r"^[a-f0-9]{40}$")
MAX_BYTES = 32 * 1024 * 1024

def dump(obj):
    return json.dumps(obj, ensure_ascii=True, sort_keys=True, separators=(",", ":"), allow_nan=False).encode("ascii")

def sha(data):
    return hashlib.sha256(data).hexdigest()

def git_sha(data):
    return hashlib.sha1(("blob %d\0" % len(data)).encode("ascii") + data).hexdigest()

def fetch_blob(entry):
    h, n = entry["sha"], entry["size"]
    if not isinstance(h, str) or not HEX40.fullmatch(h) or type(n) is not int or not 0 < n <= MAX_BYTES:
        raise ValueError("invalid blob metadata")
    r = subprocess.run(["gh", "api", "repos/" + REPO + "/git/blobs/" + h],
                       capture_output=True, timeout=45, check=True)
    j = json.loads(r.stdout)
    if j.get("encoding") != "base64" or j.get("sha") != h or j.get("size") != n:
        raise ValueError("blob metadata mismatch")
    data = base64.b64decode("".join(j["content"].split()), validate=True)
    if len(data) != n or git_sha(data) != h:
        raise ValueError("blob integrity mismatch")
    return data

def localname(tag):
    return tag.rsplit("}", 1)[-1]

def index_xml(raw, source, emit):
    if len(raw) > MAX_BYTES or re.search(br"<!\s*ENTITY\b", raw, re.I):
        raise ValueError("size or entity declaration rejected")
    root = ET.fromstring(raw)
    if localname(root.tag) not in ("Statute", "Regulation"):
        raise ValueError("unexpected document root")
    counts, ids, fids, ref_types, targets = (collections.Counter() for _ in range(5))
    seq = 0
    roots = []
    def visit(e, parent, position, section, owner):
        nonlocal seq
        seq += 1
        ordinal = seq
        tag = localname(e.tag)
        attrs = dict(e.attrib)
        ident, fid = attrs.get(LIMS+"id"), attrs.get(LIMS+"fid")
        if ident: ids[ident] += 1
        if fid: fids[fid] += 1
        counts[e.tag] += 1
        label = e.findtext("Label")
        if tag == "Section":
            section = ordinal
        if ident: owner = ordinal
        # The structural hash includes text, attributes, child order and tails.
        # Source bytes separately preserve XML lexical form, comments and PIs.
        own = {"tag": e.tag, "attributes": attrs, "text": e.text, "tail": e.tail}
        children = [visit(child, ordinal, pos, section, owner) for pos, child in enumerate(e, 1)]
        h = sha(dump({"own": own, "children": children}))
        row = {"ordinal": ordinal, "parent": parent, "position": position,
               "tag": e.tag, "id": ident, "fid": fid, "section": section,
               "owner": owner, "label": label, "attributes": attrs,
               "text_sha256": sha(dump(e.text)), "tail_sha256": sha(dump(e.tail)),
               "subtree_sha256": h}
        if "ref" in tag.lower() or any(localname(k).lower() in ("link","href","idref","ref") for k in attrs):
            ref_types[tag] += 1
            row["reference_candidate"] = True
            if "link" in attrs:
                targets[(attrs.get("reference-type","unknown"), attrs["link"])] += 1
            # No reference is claimed resolved by structural observation.
            row["reference_status"] = "unreviewed"
        if tag == "Section":
            roots.append({"ordinal": ordinal, "id": ident, "fid": fid, "label": label, "sha256": h})
        emit(row)
        return h
    tree_hash = visit(root, None, 1, None, None)
    independent = collections.Counter(e.tag for e in root.iter())
    if counts != independent or seq != sum(independent.values()):
        raise ValueError("element accounting mismatch")
    # Keep every duplicated ID visible; ordinals, not publisher IDs, are unique.
    return {"source": source, "raw_bytes": len(raw), "raw_sha256": sha(raw),
            "git_blob_sha": git_sha(raw), "root": root.tag, "root_attributes": dict(root.attrib),
            "structural_sha256": tree_hash, "element_count": seq,
            "tag_counts": dict(sorted(counts.items())), "identified_elements": sum(ids.values()),
            "duplicate_ids": {k:v for k,v in sorted(ids.items()) if v>1},
            "fid_elements": sum(fids.values()), "duplicate_fids": {k:v for k,v in sorted(fids.items()) if v>1},
            "section_count": len(roots), "sections": sorted(roots,key=lambda x:x["ordinal"]),
            "reference_candidates": sum(ref_types.values()), "reference_tags": dict(sorted(ref_types.items())),
            "link_targets": [{"reference_type":k[0],"link":k[1],"occurrences":v} for k,v in sorted(targets.items())],
            "semantic_rules_reviewed": 0, "semantic_coverage_complete": False}

def run(baseline, out, language):
    if baseline.get("schema") != "federal-tax-source-observation/v1" or baseline.get("repository") != REPO:
        raise ValueError("baseline identity")
    commit = baseline.get("commit")
    if not isinstance(commit,str) or not HEX40.fullmatch(commit):
        raise ValueError("baseline commit")
    entries = baseline["entries"]
    if len(entries) != 12 or any(not k.startswith(("eng/","fra/")) or not k.endswith(".xml") for k in entries):
        raise ValueError("expected pinned 12-file baseline")
    selected = sorted(k for k in entries if k.startswith(language+"/"))
    if len(selected) != 6:
        raise ValueError("expected six documents per language")
    out.mkdir(parents=True, exist_ok=False)
    reports = []
    for i,k in enumerate(selected,1):
        raw = fetch_blob(entries[k])
        filename = "%s-%02d-%s.jsonl.gz" % (language,i,entries[k]["sha"][:12])
        digest = hashlib.sha256()
        with (out/filename).open("xb") as f:
            with gzip.GzipFile(filename="",mode="wb",fileobj=f,mtime=0,compresslevel=3) as z:
                def emit(row):
                    line = dump(row)+b"\n"
                    digest.update(line)
                    z.write(line)
                report = index_xml(raw,k,emit)
        # Re-read the complete generated index, not just the last record.
        # Ordinals are a compact uniqueness and coverage proof.
        verify = hashlib.sha256()
        seen = bytearray(report["element_count"]+1)
        n = 0
        with gzip.open(out/filename,"rb") as f:
            for line in f:
                verify.update(line)
                row = json.loads(line)
                a = row["ordinal"]
                if type(a) is not int or not 1 <= a < len(seen) or seen[a]:
                    raise ValueError("duplicate/missing ordinal")
                seen[a] = 1
                n += 1
        if n != report["element_count"] or verify.digest() != digest.digest() or not all(seen[1:]):
            raise ValueError("index readback mismatch")
        report.update(index_file=filename,index_jsonl_sha256=digest.hexdigest(),
                      indexed_records=n,compressed_bytes=(out/filename).stat().st_size,
                      compressed_sha256=sha((out/filename).read_bytes()))
        reports.append(report)
        print(json.dumps({"source":k,"elements":n,"sections":report["section_count"],
                          "references":report["reference_candidates"],"duplicate_ids":len(report["duplicate_ids"]),
                          "root":report["root"],"raw_sha256":report["raw_sha256"]}),flush=True)
    result = {"schema":"federal-tax-xml-index-manifest/v1","source_repository":REPO,
              "source_commit":commit,"language":language,"documents":reports,
              "expected_documents":len(selected),"indexed_documents":len(reports),
              "element_accounting_complete":True,"semantic_coverage_complete":False,
              "limitations":["XML element accounting only; comments, processing instructions and lexical bytes remain in pinned raw source",
                             "Reference candidates are not resolved legal dependencies; plain-text statutory references need separate review",
                             "Consolidation dates do not establish all tax-year application/transitional provisions",
                             "Only the initial monitored core corpus, not all Canadian federal or regional laws"]}
    with (out/"manifest.json").open("xb") as f:
        f.write(json.dumps(result,indent=2,ensure_ascii=True).encode("ascii")+b"\n")
    return result

def main():
    p=argparse.ArgumentParser()
    p.add_argument("--baseline",type=pathlib.Path,required=True)
    p.add_argument("--out",type=pathlib.Path,required=True)
    p.add_argument("--language",choices=("eng","fra"),required=True)
    a=p.parse_args()
    run(json.loads(a.baseline.read_bytes()),a.out,a.language)
if __name__=="__main__":
    main()
