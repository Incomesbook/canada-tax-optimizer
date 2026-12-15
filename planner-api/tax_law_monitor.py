"""Read-only federal tax legislation change detector; not a tax rule publisher."""
import argparse
import json
import os
import pathlib
import re
import subprocess
import sys
from datetime import datetime, timezone

UPSTREAM = "justicecanada/laws-lois-xml"
PATHS = (
    "eng/acts/I-3.3.xml", "eng/regulations/C.R.C.,_c._945.xml",
    "eng/acts/E-15.xml", "eng/acts/C-8.xml", "eng/acts/E-5.6.xml",
    "eng/acts/E-14.1.xml",
    "fra/lois/I-3.3.xml", "fra/reglements/C.R.C.,_ch._945.xml",
    "fra/lois/E-15.xml", "fra/lois/C-8.xml", "fra/lois/E-5.6.xml",
    "fra/lois/E-14.1.xml",
)
SHA = re.compile(r"^[a-f0-9]{40}$")

def gh_json(endpoint):
    # Endpoints are constructed solely from pinned public repo and verified SHA.
    p = subprocess.run(["gh", "api", endpoint], capture_output=True,
                       timeout=45, check=False)
    if p.returncode:
        raise RuntimeError("GitHub read failed (exit %s)" % p.returncode)
    return json.loads(p.stdout)

def valid_entry(entry):
    return (isinstance(entry, dict) and
            isinstance(entry.get("sha"), str) and SHA.fullmatch(entry["sha"]) and
            type(entry.get("size")) is int and entry["size"] > 0)

def get_snapshot():
    head = gh_json("repos/" + UPSTREAM + "/commits/main")["sha"]
    if not isinstance(head, str) or not SHA.fullmatch(head):
        raise ValueError("invalid upstream commit")
    t = gh_json("repos/" + UPSTREAM + "/git/trees/" + head + "?recursive=1")
    if t.get("truncated") is not False or not isinstance(t.get("tree"), list):
        raise ValueError("incomplete upstream tree")
    entries = {}
    for e in t["tree"]:
        name = e.get("path")
        if name not in PATHS:
            continue
        if name in entries or e.get("type") != "blob" or not valid_entry(e):
            raise ValueError("invalid or duplicate monitored entry: " + str(name))
        entries[name] = {"sha": e["sha"], "size": e["size"]}
    return {"schema": "federal-tax-source-observation/v1", "repository": UPSTREAM,
            "commit": head, "observed_at": datetime.now(timezone.utc).isoformat(),
            "entries": entries}

def compare(baseline, current):
    for snap in (baseline, current):
        if snap.get("schema") != "federal-tax-source-observation/v1" or snap.get("repository") != UPSTREAM:
            raise ValueError("source identity mismatch")
        if not isinstance(snap.get("commit"), str) or not SHA.fullmatch(snap["commit"]):
            raise ValueError("invalid commit")
        entries = snap.get("entries")
        if not isinstance(entries, dict) or any(k not in PATHS or not valid_entry(v) for k, v in entries.items()):
            raise ValueError("invalid source entries")
    if set(baseline["entries"]) != set(PATHS):
        raise ValueError("baseline incomplete")
    differences = []
    for p in PATHS:
        a, b = baseline["entries"][p], current["entries"].get(p)
        if a != b:
            differences.append({"path": p, "kind": "missing" if b is None else "changed",
                                "before": a, "after": b})
    return {"scope": "12 English/French core federal documents only",
            "baseline_commit": baseline["commit"], "observed_commit": current["commit"],
            "expected": len(PATHS), "observed": len(current["entries"]),
            "differences": differences, "review_required": bool(differences),
            "rule_activation": False, "tax_completeness": False}

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--baseline", type=pathlib.Path, required=True)
    args = parser.parse_args()
    try:
        baseline = json.loads(args.baseline.read_text(encoding="utf-8"))
        report = compare(baseline, get_snapshot())
        output = json.dumps(report, indent=2, ensure_ascii=True)
        print(output)
        if summary := os.environ.get("GITHUB_STEP_SUMMARY"):
            with open(summary, "a", encoding="utf-8") as f:
                f.write("## Federal tax legislation observation\n\n")
                f.write("Source changes require review. No calculation rules are activated.\n\n")
                f.write("~~~json\n" + output + "\n~~~\n")
        return 2 if report["review_required"] else 0
    except (OSError, ValueError, KeyError, TypeError, RuntimeError, subprocess.TimeoutExpired) as exc:
        print("Observation failed: " + type(exc).__name__ + ": " + str(exc)[:200], file=sys.stderr)
        return 1

if __name__ == "__main__":
    sys.exit(main())
