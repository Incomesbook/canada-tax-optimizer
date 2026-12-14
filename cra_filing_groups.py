"""Source-scoped filing relationships for the shared Canadian catalogue.

The resulting data is a display and applicability-review graph, not an
automatic determination of filing obligations or a monetary tax model.
"""
import concurrent.futures
import hashlib
import json
import re
from refresh_catalogues import ROOT, download, put, sha, text
from html.parser import HTMLParser
from urllib.parse import urljoin, urlsplit

BASE = "https://www.canada.ca/en/revenue-agency/services/"
PAGES = {
    "personal": BASE + "forms-publications/tax-packages-years/general-income-tax-benefit-package.html",
    "sole": BASE + "tax/businesses/small-businesses-self-employed-income/setting-your-business/sole-proprietorship.html",
    "industry": BASE + "tax/businesses/topics/sole-proprietorships-partnerships/report-business-income-expenses/industry-codes.html",
    "corporation": BASE + "tax/businesses/topics/corporations/corporation-income-tax-return/who-file-a-corporation-income-tax-return.html",
    "gifi": BASE + "forms-publications/publications/rc4088/general-index-financial-information-gifi.html",
    "partnership": BASE + "tax/businesses/topics/sole-proprietorships-partnerships/t5013-partnership-information-return-filing-requirements/filing-t5013-partnership-information-return.html",
    "partnership_guide": BASE + "forms-publications/publications/t4068/guide-partnership-information-return-t5013-forms.html",
    "trust": BASE + "tax/trust-administrators/t3-return/filing-trust-return/who-should-file.html",
    "accounts": BASE + "tax/businesses/topics/business-registration/business-number-program-account/need-program-accounts.html",
    "payroll": BASE + "tax/businesses/topics/payroll/completing-filing-information-returns/t4-information-employers/t4-summary.html",
    "rental": BASE + "tax/businesses/topics/rental-income/completing-form-t776-statement-real-estate-rentals.html",
    "foreign": BASE + "tax/international-non-residents/information-been-moved/foreign-reporting/foreign-income-verification-statement.html",
    "gst": BASE + "tax/businesses/topics/gst-hst-businesses/calculate-prepare-report/which-gst-hst-return-use-your-situation.html",
}
# Model IDs are only stable join keys. Do not infer tax status from the name.
PROFILES = {
    "individual": ["lf_individual_natural_person"],
    "sole": ["lf_sole_proprietorship", "lf_sole_proprietorship_dba_trade_name"],
    "corporation": [
        "lf_federal_corporation_cbca", "lf_ontario_corporation_obca",
        *["lf_provincial_corporation_other:" + r for r in "AB BC MB NB NL NS PE QC SK NT NU YT".split()],
        *["lf_unlimited_liability_corporation_ab_bc_:" + r for r in "AB BC NS".split()],
        "lf_unlimited_liability_corporation_pei", "lf_professional_corporation",
        "lf_co_operative_corporation", "lf_non_share_capital_corporation",
        "regional:BC:ccc", "regional:BC:benefit", "regional:NS:guarantee",
        "regional:NS:cic", "regional:NS:pihc",
    ],
    "partnership": ["lf_general_partnership", "lf_limited_partnership",
                    "lf_limited_liability_partnership", "regional:QC:sep"],
    "trust": [
        "lf_inter_vivos_trust", "lf_testamentary_trust", "lf_family_discretionary_trust",
        "lf_bare_trust_nominee_arrangement", "lf_alter_ego_trust",
        "lf_joint_spousal_common_law_partner_trust", "lf_spousal_common_law_partner_trust",
        "lf_qualified_disability_trust", "lf_unit_trust", "lf_mutual_fund_trust",
        "lf_master_trust", "lf_employee_trust", "lf_employee_benefit_plan_trust",
        "lf_employee_life_and_health_trust", "lf_employee_ownership_trust",
        "lf_retirement_compensation_arrangement_tr", "lf_insurance_segregated_fund_trust",
        "lf_specified_investment_flow_through_trus", "lf_communal_organization_trust",
        "lf_blind_revocable_trust", "lf_blind_irrevocable_trust",
        "lf_amateur_athlete_trust", "lf_qualified_environmental_trust",
        "lf_land_settlement_government_funded_sett", "lf_other_express_trust",
        "lf_estate", "lf_graduated_rate_estate", "regional:QC:commercialtrust",
    ],
}
# These categories are not safely classified into a filing regime solely by their label.
REVIEW = [
    "lf_business_name_registration_only_not_an", "lf_foreign_corporation_registered_extra_p",
    "lf_numbered_corporation_naming_option", "lf_joint_venture_contractual_unincorporat",
    "lf_co_operative", "lf_non_profit_corporation_society", "lf_unincorporated_association",
    "lf_registered_charity_legal_organization", "lf_public_private_foundation_owner_organi",
    "lf_branch_permanent_establishment", "lf_federal_government_entity",
    "lf_provincial_territorial_entity", "lf_municipal_entity",
    "lf_crown_government_controlled_entity", "lf_other_public_body",
    "regional:QC:syndicate", "regional:QC:group", "regional:BC:strata",
    *["regional:" + r + ":condo" for r in "ON NB NL NS SK AB MB NT NU PE YT".split()],
]
# profile, subgroup, code, document kind, evidence page, explicit evidence token,
# role, condition. Every condition is deliberately not an automated filing decision.
RULES = [
    ("individual", "income-return", "T1", "family", "personal", "T1 income tax package",
     "return-family", "If a personal return is required or filed; select the tax-year and residence package."),
    ("sole", "income-return", "T1", "family", "sole", "T1 income tax and benefit return",
     "return-family", "Report business income or loss through the individual return; filing conditions apply."),
    ("sole", "business-activities", "T2125", "form", "sole", "T2125",
     "activity-statement", "Business or professional income; financial statements or the applicable form."),
    ("sole", "business-activities", "T2042", "form", "sole", "T2042",
     "activity-statement", "Farming activity; select the applicable reporting arrangement."),
    ("sole", "business-activities", "T2121", "form", "sole", "T2121",
     "activity-statement", "Fishing activity."),
    *[("sole", "agricultural-programs", c, "form", "sole", c, "activity-statement",
       "Only for the applicable AgriStability/AgriInvest reporting arrangement; not cumulative with an alternative.")
      for c in ("T1163", "T1164", "T1273", "T1274")],
    ("sole", "guidance", "T4002", "publication", "sole", "T4002",
     "guide", "Guidance, not a filed return."),
    ("sole", "classification", "NAICS", "classification", "industry", "NAICS",
     "industry-code", "Use the applicable main-activity code when completing the relevant activity statement."),
    ("corporation", "income-return", "T2", "form", "corporation", "T2",
     "return", "Check residency, filing requirement and exemptions; special corporation rules may apply."),
    *[("corporation", "financial-statements", c, "form", "gifi", c, "financial-schedule",
       "Where applicable; exceptions include certain inactive corporations and insurance corporations.")
      for c in ("T2SCH100", "T2SCH101", "T2SCH125", "T2SCH141")],
    ("corporation", "guidance", "RC4088", "publication", "gifi", "GIFI",
     "guide", "Financial classification guidance; not an additional expense."),
    ("partnership", "information-return", "T5013", "form", "partnership", "T5013",
     "information-slip", "Only when reporting criteria are met; not a separate income-tax return."),
    ("partnership", "information-return", "T5013FIN", "form", "partnership_guide", "T5013 FIN",
     "financial-return", "If partnership information filing and the relevant schedules apply."),
    ("partnership", "information-return", "T5013SUM", "form", "partnership", "T5013SUM",
     "summary", "If the information-return or nominee reporting requirement applies."),
    ("partnership", "guidance", "T4068", "publication", "partnership_guide", "T4068",
     "guide", "Filing criteria and schedules; not a separate tax charge."),
    ("trust", "income-return", "T3RET", "form", "trust", "T3RET",
     "return", "Review trust type, tax year, residency and exceptions; special trusts may use a different return."),
    ("individual", "rental", "T776", "form", "rental", "T776",
     "activity-statement", "If reporting real estate rental income and expenses; distinguish property from business income."),
    ("sole", "rental", "T776", "form", "rental", "T776",
     "activity-statement", "Only if the individual separately reports applicable rental income."),
    *[(p, "foreign-reporting", "T1135", "form", "foreign", "T1135",
       "information-return", "Only for a specified Canadian entity meeting the foreign-property reporting conditions and exceptions.")
      for p in ("individual", "sole", "corporation", "partnership", "trust")],
    ("corporation", "accounts", "RC", "program", "accounts", "income tax (RC)",
     "program-account", "Corporation income-tax program account, not a legal-form code."),
    ("partnership", "accounts", "RZ", "program", "partnership", "RZ program identifier",
     "program-account", "If a partnership information return is required."),
    *[(p, "gst-hst", "RT", "program", "accounts", "GST/HST (RT)", "program-account",
       "Only when GST/HST registration and reporting conditions apply.")
      for p in ("sole", "corporation", "partnership", "trust")],
    *[(p, "gst-hst", c, "return-family", "gst", c, "return-family",
       "Only for an applicable GST/HST registrant; regular electronic or eligible paper method. These are alternative identifiers, not cumulative returns.")
      for p in ("sole", "corporation", "partnership", "trust") for c in ("GST34", "GST62")],
    *[(p, "payroll", "RP", "program", "accounts", "deductions (RP)", "program-account",
       "Only when employer or payer registration conditions apply.")
      for p in ("sole", "corporation", "partnership", "trust")],
    *[(p, "payroll", "T4", "form", "payroll", "T4 slips", "information-slip",
       "If the applicable employer reporting requirements are met.")
      for p in ("sole", "corporation", "partnership", "trust")],
    *[(p, "payroll", "T4SUM", "form", "payroll", "T4SUM", "summary",
       "When the applicable T4 reporting requirements are met; not a separate wage expense.")
      for p in ("sole", "corporation", "partnership", "trust")],
]
SPECIAL_TITLES = {
    "T1": "Income tax and benefit return",
    "NAICS": "North American Industry Classification System",
    "RC": "Corporation income tax",
    "RP": "Payroll deductions",
    "RT": "GST/HST",
    "RZ": "Information returns",
    "GST34": "GST/HST return",
    "GST62": "GST/HST return",
}
GROUP_TITLES = {
    "income-return": "Income tax return", "business-activities": "Business and professional activities",
    "agricultural-programs": "Agricultural programs", "financial-statements": "Financial statements",
    "information-return": "Information return", "accounts": "Program accounts",
    "gst-hst": "GST/HST", "payroll": "Payroll", "rental": "Rental income",
    "foreign-reporting": "Foreign reporting", "guidance": "Guidance", "classification": "Classification",
}


# V356: distinct legal/tax profiles and income-axis document references.
# A slip received is not a form the recipient issues, and never an extra amount.
SLIP_ROOT = BASE + "tax/individuals/topics/about-your-tax-return/tax-return/completing-a-tax-return/tax-slips"
PAGES.update({
    "slips": SLIP_ROOT + ".html",
    "t5008_recipient": SLIP_ROOT + "/understand-your-tax-slips/t5-slips/t5008-statement-securities-transactions-slip-information-individuals.html",
    "employment_income": BASE + "tax/individuals/topics/about-your-tax-return/tax-return/completing-a-tax-return/personal-income/line-10100-employment-income.html",
    "t5_recipient": SLIP_ROOT + "/understand-your-tax-slips/t5-slips/t5-statement-investment-income-slip-information-individuals.html",
    "npo": BASE + "forms-publications/publications/t4117/income-tax-guide-non-profit-organization-information-return.html",
    "charity": BASE + "charities-giving/charities/operating-a-registered-charity/filing-t3010-charity-return/before-file.html",
    "trust_guide": BASE + "forms-publications/publications/t4013/t3-trust-guide.html",
    "foreign_corp": BASE + "tax/international-non-residents/businesses-international-non-resident-taxes/income-tax-information-non-resident-corporations.html",
    "td1": BASE + "forms-publications/publications/rc4157/deducting-income-tax-on-pension-other-income-filing-t4a-slip-summary.html",
})
SPECIAL_PROFILES = {
    "npo": ["lf_non_profit_corporation_society", "lf_unincorporated_association"],
    "charity": ["lf_registered_charity_legal_organization", "lf_public_private_foundation_owner_organi"],
    "foreign-corporation": ["lf_foreign_corporation_registered_extra_p"],
    "rca-trust": ["lf_retirement_compensation_arrangement_tr"],
    "athlete-trust": ["lf_amateur_athlete_trust"],
    "environmental-trust": ["lf_qualified_environmental_trust"],
}
for p, ids in SPECIAL_PROFILES.items():
    for id_ in ids:
        if id_ in REVIEW:
            REVIEW.remove(id_)
        elif id_ in PROFILES["trust"]:
            PROFILES["trust"].remove(id_)
        else:
            raise ValueError("unexpected special entity ID: " + id_)
    PROFILES[p] = ids

INCOME_PROFILES = {
    "income-" + id_: ["income:" + id_]
    for id_ in ("salary", "business", "dividend", "gain", "interest", "partner", "trust", "other",
                "rental", "pension", "registered", "benefits")
}

GROUP_TITLES.update({
    "received-slips": "Tax slips received",
    "personal-forms": "Forms completed by the taxpayer",
    "special-returns": "Special returns",
    "conditional-status": "Returns depending on confirmed status",
})
SPECIAL_TITLES.update({
    "T4A(OAS)": "Statement of Old Age Security",
    "T4A(P)": "Statement of Canada Pension Plan Benefits",
})
RULES += [
    ("npo", "conditional-status", "T1044", "form", "npo", "T1044", "information-return",
     "Only if the organization meets the NPO definition and subsection 149(12) filing conditions."),
    ("npo", "conditional-status", "T2", "form", "npo", "T2", "return",
     "If the organization is a corporation; NPO status alone does not remove the corporation return obligation."),
    ("npo", "conditional-status", "T3RET", "form", "npo", "T3", "return",
     "If the organization is a trust or subject to the applicable trust filing rules; not a substitute for T1044."),
    ("charity", "special-returns", "T3010", "form", "charity", "T3010", "information-return",
     "Only if registered charity status is confirmed; a foundation label alone is insufficient."),
    ("foreign-corporation", "conditional-status", "T2", "form", "foreign_corp", "T2", "return",
     "Determine residence and Canadian business/property facts, exemptions and treaty rules; registration alone does not determine tax liability."),
    ("foreign-corporation", "conditional-status", "T2SCH20", "form", "foreign_corp", "Schedule 20", "financial-schedule",
     "Only if Part XIV additional tax on non-resident corporations is applicable; treaty provisions may affect the result."),
    ("rca-trust", "special-returns", "T3-RCA", "form", "trust_guide", "T3-RCA", "return",
     "For the RCA portion of the arrangement; a separate T3 may apply to a different component."),
    ("athlete-trust", "special-returns", "T3ATH-IND", "form", "trust_guide", "T3ATH-IND", "return",
     "For an applicable amateur athlete trust under current reporting rules."),
    ("athlete-trust", "special-returns", "T3SCH15", "form", "trust_guide", "Schedule 15", "financial-schedule",
     "When the amateur athlete trust beneficial ownership reporting rules apply."),
    ("environmental-trust", "special-returns", "T3M", "form", "trust_guide", "T3M", "return",
     "For the applicable environmental trust; verify qualification and applicable Part XII.4 tax."),
    ("income-salary", "received-slips", "T4", "form", "employment_income", "T4 slip", "recipient-slip",
     "Employment remuneration normally in box 14, generally line 10100 subject to CRA adjustments; employer issues the slip."),
    ("income-salary", "personal-forms", "TD1", "form", "td1", "TD1", "taxpayer-completed",
     "Personal tax credits form given to employer or payer when required; not a T1 return or income amount."),
    ("income-business", "personal-forms", "T2125", "form", "sole", "T2125", "activity-statement",
     "Business or professional activity; use applicable reporting forms and expenses; do not count gross and net twice."),
    ("income-business", "received-slips", "T5008", "form", "t5008_recipient", "13500", "recipient-slip",
     "Securities transactions on income account may be business income; not automatically capital gains. Never sum both treatments."),
    ("income-business", "received-slips", "T4A", "form", "slips", "T4A", "recipient-slip",
     "Only amounts that qualify as business or professional income; inspect applicable boxes and avoid counting income again."),
    ("income-dividend", "received-slips", "T5", "form", "t5_recipient", "12000", "recipient-slip",
     "Applicable taxable dividend amounts; lines 12000/12010 are not additive."),
    ("income-dividend", "received-slips", "T3", "form", "slips", "T3", "recipient-slip",
     "Trust allocations may contain dividends; inspect applicable boxes, not the whole slip as dividend income."),
    ("income-gain", "received-slips", "T5008", "form", "t5008_recipient", "Schedule 3", "recipient-slip",
     "Only transactions on capital account; verify adjusted cost base and proceeds; slip is not a gain amount."),
    ("income-gain", "personal-forms", "5000-S3", "form", "t5008_recipient", "Schedule 3", "taxpayer-completed",
     "Schedule 3 when reporting dispositions on capital account; use applicable tax-year package."),
    ("income-gain", "received-slips", "T5", "form", "t5_recipient", "17400", "recipient-slip",
     "Capital gains dividends, if applicable; report using Schedule 3 as directed."),
    ("income-interest", "received-slips", "T5", "form", "t5_recipient", "12100", "recipient-slip",
     "Applicable investment interest; report income even if no slip is issued."),
    ("income-interest", "received-slips", "T5008", "form", "t5008_recipient", "12100", "recipient-slip",
     "Bearer-form debt obligations only where the CRA investment-income treatment applies."),
    ("income-interest", "received-slips", "T3", "form", "slips", "T3", "recipient-slip",
     "Applicable trust allocations of interest or other investment income; inspect the boxes."),
    ("income-partner", "received-slips", "T5013", "form", "slips", "T5013", "recipient-slip",
     "Partner receives allocated amounts; distinguish active business income from limited/non-active partner income and other allocations."),
    ("income-trust", "received-slips", "T3", "form", "slips", "T3", "recipient-slip",
     "Beneficiary receives allocations; distinguish income type and boxes; not a trust return filed by beneficiary."),
    ("income-other", "received-slips", "T4A", "form", "slips", "T4A", "recipient-slip",
     "Only the relevant other-income boxes, not all T4A amounts."),
    ("income-rental", "personal-forms", "T776", "form", "rental", "T776", "activity-statement",
     "Rental property income and expenses where applicable; distinguish rental business activity."),
    *[("income-pension", "received-slips", c, k, "slips", c, "recipient-slip",
       "Report the relevant pension amounts and boxes under the applicable T1 instructions.")
      for c,k in (("T4A","form"),("T4A(OAS)","slip-family"),("T4A(P)","slip-family"),("T4RIF","form"))],
    *[("income-registered", "received-slips", c, "form", "slips", c, "recipient-slip",
       "Report only the applicable taxable or deductible amounts under registered plan rules.")
      for c in ("T4RSP","T4RIF","T4FHSA")],
    ("income-benefits", "received-slips", "T4E", "form", "slips", "T4E", "recipient-slip",
     "Employment insurance or other reported benefits; distinguish benefit income from repayments."),
]
# References carry distinct reporting actors; document title/identity remains from CRA.
ACTORS = {"recipient-slip":"recipient", "taxpayer-completed":"taxpayer",
          "activity-statement":"taxpayer", "return":"filing-entity",
          "information-return":"filing-entity", "information-slip":"issuer",
          "summary":"issuer", "financial-return":"filing-entity",
          "financial-schedule":"filing-entity", "program-account":"registrant"}


def norm(s):
    return " ".join(s.casefold().split())


def read_source(sources, k):
    m = sources[k]["data"]
    raw = (ROOT / m["path"]).read_bytes()
    if len(raw) != m["bytes"] or sha(raw) != m["sha256"]:
        raise ValueError("source digest: " + k)
    data = json.loads(raw)
    if data["kind"] != k or len(data["rows"]) != sources[k]["count"]:
        raise ValueError("source identity: " + k)
    return data


def evidence(raw, token):
    s = raw.decode("utf-8-sig")
    main = re.search(r"<main\b[^>]*>(.*?)</main>", s, re.I | re.S)
    if not main:
        raise ValueError("official main content not found")
    plain = norm(text(main[1]))
    needle = norm(token)
    match = re.search(r"(?<![a-z0-9])" + re.escape(needle) + r"(?![a-z0-9])", plain)
    if not match:
        raise ValueError("explicit evidence missing: " + token)
    # Changes to the context are retained as a reviewable fingerprint.
    return hashlib.sha256(plain[max(0, match.start()-120):match.end()+120].encode()).hexdigest()


def build(documents, links, pages):
    docs = {}
    for r in documents:
        if not r["archived"]:
            docs.setdefault((r["documentKind"], r["code"].casefold()), []).append(r)
    field_index = {}
    for r in links:
        field_index.setdefault(r["code"], set()).add((r["sourceKind"], r["sourceNamespace"]))
    seen = set()
    rows = []
    all_ids = [i for ids in PROFILES.values() for i in ids] + REVIEW
    if len(all_ids) != len(set(all_ids)):
        raise ValueError("duplicate entity profile")
    for profile, group, code, kind, page, token, role, condition in RULES:
        key = (profile, group, code)
        if key in seen:
            raise ValueError("duplicate filing relationship: " + repr(key))
        seen.add(key)
        proof = evidence(pages[page], token)
        if kind in ("form", "publication"):
            hits = docs.get((kind, code.casefold()), [])
            if len(hits) != 1:
                raise ValueError("document not uniquely active: " + code)
            doc = hits[0]
            title, url = doc["title"], doc["source"]
        else:
            title, url = SPECIAL_TITLES[code], PAGES[page]
        field_groups = set(field_index.get(code, set()))
        if code == "T1":
            field_groups.add(("T1", "CRA:T1"))
        if code == "T2":
            field_groups.add(("T2", "CRA:T2:040"))
        if code == "T3RET":
            field_groups.add(("T3", "CRA:T3"))
        if code.startswith("T2SCH") and group == "financial-statements":
            field_groups.update(field_index.get("RC4088", set()))
        # A field group is only a reference, never proof of an obligation or a tax amount.
        rows.append({
            "namespace": "CRA:FILING:" + profile.upper(), "code": code,
            "title": title, "source": url, "table": group,
            "profile": profile, "group": group, "groupTitle": GROUP_TITLES[group],
            "documentKind": kind, "relationship": role, "applicability": "conditional-review",
            "reportingActor": ACTORS.get(role, "reference"),
            "condition": condition, "ruleSource": PAGES[page], "evidenceSha256": proof,
            "fieldGroups": [{"sourceKind": k, "sourceNamespace": n} for k, n in sorted(field_groups)],
            "scope": "reference and conditional applicability; not a filing decision or a monetary rule",
        })
    return rows


# Discover explicit official document links from each relevant guidance page.
# A direct link is evidence of a reference, not evidence of filing eligibility.
DISCOVERY_PAGES = {
    "individual": ("personal", "rental", "foreign"),
    "sole": ("sole", "industry", "rental", "foreign"),
    "corporation": ("corporation", "gifi", "foreign"),
    "partnership": ("partnership", "partnership_guide", "foreign"),
    "trust": ("trust", "foreign"),
}


class MainLinks(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.in_main = False
        self.heading = None
        self.section = ""
        self.heading_text = []
        self.href = None
        self.anchor_text = []
        self.rows = []

    def handle_starttag(self, tag, attrs):
        if tag == "main":
            self.in_main = True
        if not self.in_main:
            return
        if tag in ("h2", "h3", "h4"):
            self.heading, self.heading_text = tag, []
        if tag == "a":
            self.href, self.anchor_text = dict(attrs).get("href"), []

    def handle_data(self, value):
        if self.heading:
            self.heading_text.append(value)
        if self.href is not None:
            self.anchor_text.append(value)

    def handle_endtag(self, tag):
        if tag == "main":
            self.in_main = False
        if not self.in_main:
            return
        if tag == self.heading:
            self.section = " ".join("".join(self.heading_text).split())
            self.heading = None
        if tag == "a" and self.href is not None:
            self.rows.append((self.href, self.section,
                              " ".join("".join(self.anchor_text).split())))
            self.href = None


def canonical_url(url):
    p = urlsplit(url)
    if p.scheme != "https" or p.netloc != "www.canada.ca":
        return ""
    return p.path.rstrip("/")


def row_key(row):
    return "|".join((row["profile"], row["group"], row["code"]))


def discover_references(documents, links, pages, core):
    index, inactive_index = {}, {}
    for doc in documents:
        path = canonical_url(doc["source"])
        if not path:
            continue
        inactive = doc["archived"] or bool(re.match(r"^\s*(?:ARCHIVED|CANCELLED|CANCELED)\b", doc["title"], re.I))
        target = inactive_index if inactive else index
        target.setdefault(path, []).append(doc)
    field_index = {}
    for link in links:
        field_index.setdefault(link["code"], set()).add((link["sourceKind"], link["sourceNamespace"]))
    known = {(r["profile"], r["documentKind"], r["code"]) for r in core}
    refs, ambiguous, inactive_links = {}, set(), set()
    parsed = {}
    for profile, page_keys in DISCOVERY_PAGES.items():
        for page in page_keys:
            if page not in parsed:
                parser = MainLinks()
                parser.feed(pages[page].decode("utf-8-sig"))
                parser.close()
                parsed[page] = parser.rows
            for href, section, label in parsed[page]:
                target = urljoin(PAGES[page], href)
                path = canonical_url(target)
                for d in inactive_index.get(path, []):
                    inactive_links.add((profile, PAGES[page], d["code"], d["source"]))
                matches = index.get(path, [])
                if not matches:
                    continue
                if len(matches) != 1:
                    ambiguous.add((profile, PAGES[page], target))
                    continue
                doc = matches[0]
                key = (profile, doc["documentKind"], doc["code"])
                if key in known:
                    continue
                if key not in refs:
                    refs[key] = (doc, set())
                refs[key][1].add((PAGES[page], section, label))
    rows = []
    for (profile, kind, code), (doc, contexts) in sorted(refs.items()):
        proof = [{"source": u, "section": s, "anchor": a} for u, s, a in sorted(contexts)]
        group = "referenced-" + kind
        rows.append({
            "namespace": "CRA:FILING:" + profile.upper(), "code": code,
            "title": doc["title"], "source": doc["source"], "table": group,
            "profile": profile, "group": group,
            "groupTitle": "Additional forms — CRA references" if kind == "form" else "Additional guidance — CRA references",
            "documentKind": kind, "relationship": "direct-official-link",
            "applicability": "unreviewed-source-reference",
            "condition": "Explicitly linked by CRA guidance. Review relevance and applicability before filing.",
            "ruleSource": proof[0]["source"], "references": proof,
            "evidenceSha256": sha(json.dumps(proof, sort_keys=True, ensure_ascii=False).encode()),
            "fieldGroups": [{"sourceKind": k, "sourceNamespace": n}
                            for k, n in sorted(field_index.get(code, set()))],
            "scope": "source reference only; not a filing requirement or a monetary rule",
        })
    return rows, sorted(ambiguous), sorted(inactive_links)


def preserve_review(rows, previous):
    old = {row_key(r): r for r in previous}
    for r in rows:
        if r["applicability"] != "conditional-review":
            continue
        prior = old.get(row_key(r), {})
        baseline = prior.get("reviewedEvidenceSha256", prior.get("evidenceSha256", r["evidenceSha256"]))
        r["reviewedEvidenceSha256"] = baseline
        if baseline != r["evidenceSha256"]:
            r["applicability"] = "source-changed-review"
    return rows


def menu_projection(rows):
    """Canonical UI tree; keep raw records and merge only explicitly known alternatives."""
    profiles = {}
    keys = set()
    for r in rows:
        key = row_key(r)
        if key in keys:
            raise ValueError("duplicate menu row: " + key)
        keys.add(key)
        groups = profiles.setdefault(r["profile"], {})
        group = groups.setdefault(r["group"], {"id": r["group"], "title": r["groupTitle"], "documents": []})
        is_alternative = (r["group"] == "gst-hst" and r["code"] in ("GST34", "GST62")
                          and r["relationship"] == "return-family")
        node_key = r["profile"] + "|gst-hst|GST34-GST62" if is_alternative else key
        documents = group["documents"]
        if r["relationship"] == "direct-official-link":
            ref = r["references"][0]
            section_title = ref["section"] or "Other linked material"
            section_id = sha((ref["source"] + "|" + section_title).encode())[:16]
            sections = group.setdefault("sections", [])
            section = next((s for s in sections if s["id"] == section_id), None)
            if section is None:
                section = {"id": section_id, "title": section_title, "source": ref["source"], "documents": []}
                sections.append(section)
            documents = section["documents"]
        node = next((x for x in documents if x["key"] == node_key), None) if is_alternative else None
        if node:
            node["codes"].append(r["code"])
            node["rowKeys"].append(key)
        else:
            documents.append({"key": node_key, "title": r["title"],
                                       "codes": [r["code"]], "rowKeys": [key]})
    tree = {p: list(gs.values()) for p, gs in profiles.items()}
    used = [k for gs in tree.values() for g in gs
            for part in [g, *g.get("sections", [])]
            for n in part["documents"] for k in n["rowKeys"]]
    if len(used) != len(keys) or set(used) != keys:
        raise ValueError("menu projection lost rows")
    return tree


# V356.1: assign each contextual relationship one presentation owner.
# Raw relationships remain available for review; the UI never infers filing duties.
ROLE_PROFILES = {
    "role-employee": ["role:employee"],
    "role-issuer": ["role:issuer"],
    "role-registrant": ["role:registrant"],
    "role-foreign": ["role:foreign"],
}
INCOME_PROFILES["income-shared"] = ["income:shared"]
SHARED_RECIPIENT_SLIPS = {"T3", "T4A", "T4RIF", "T5", "T5008"}


def presentation_placement(row):
    p, g, c = row["profile"], row["group"], row["code"]
    if row["relationship"] == "direct-official-link":
        return None, "unreviewed-source-reference"
    if g == "classification":
        return None, "separate-classification-catalogue"
    if c == "T1135":
        return "role-foreign", "foreign-reporting"
    if c == "TD1":
        return "role-employee", "personal-forms"
    if g == "payroll":
        return "role-issuer", "payroll"
    if g in ("gst-hst", "accounts"):
        return "role-registrant", g
    if row["relationship"] == "recipient-slip" and c in SHARED_RECIPIENT_SLIPS:
        return "income-shared", "received-slips"
    if g in ("business-activities", "agricultural-programs") or c in ("T4002", "T2125"):
        return "income-business", "agricultural-programs" if g == "agricultural-programs" else (
            "guidance" if c == "T4002" else "personal-forms")
    if g == "rental" or c == "T776":
        return "income-rental", "personal-forms"
    return p, g


def placement_projection(rows):
    menus, nodes, placements, omitted, related = {}, {}, {}, {}, {}
    seen = set()
    for row in rows:
        key = row_key(row)
        if key in seen:
            raise ValueError("duplicate raw relationship: " + key)
        seen.add(key)
        dest, group = presentation_placement(row)
        if dest is None:
            omitted[key] = group
            continue
        code = row["code"]
        # GST34/GST62 are alternative identifiers, not simultaneous obligations.
        alternative = group == "gst-hst" and code in ("GST34", "GST62") and row["relationship"] == "return-family"
        identity = "GST34-GST62" if alternative else code
        actor = row.get("reportingActor", "reference")
        node_key = "|".join((dest, group, identity, actor))
        group_map = menus.setdefault(dest, {})
        bucket = group_map.setdefault(group, {"id": group, "title": GROUP_TITLES[group], "documents": []})
        node = nodes.get(node_key)
        if node is None:
            node = {"key": node_key, "title": row["title"], "codes": [], "rowKeys": [],
                    "actor": actor, "documentKind": row["documentKind"]}
            nodes[node_key] = node
            bucket["documents"].append(node)
        elif node["title"] != row["title"] or node["documentKind"] != row["documentKind"]:
            raise ValueError("conflicting document identity: " + node_key)
        if code not in node["codes"]:
            node["codes"].append(code)
        node["rowKeys"].append(key)
        placements[key] = node_key
        if dest != row["profile"]:
            related.setdefault(row["profile"], {}).setdefault(dest, set()).add(code)
    if set(placements) & set(omitted) or set(placements) | set(omitted) != seen:
        raise ValueError("placement lost raw relationship")
    tree = {p: list(gs.values()) for p, gs in menus.items()}
    return tree, placements, omitted, {
        p: [{"profile": d, "codes": sorted(c)} for d, c in ds.items()] for p, ds in related.items()
    }


# V356.2: disambiguate equal T1 index titles using the official EFILE record.
def line_semantics(t1, efile):
    from collections import Counter
    titles = Counter(r["title"] for r in t1 if r.get("namespace") == "CRA:T1")
    by_code = {}
    for r in efile:
        if r.get("namespace") == "CRA:RC4018:EFILE:Page 3 of the return":
            by_code.setdefault(r["code"], []).append(r)
    out = {}
    for r in t1:
        if r.get("namespace") != "CRA:T1" or titles[r["title"]] < 2:
            continue
        candidates = by_code.get(r["code"], [])
        if len(candidates) != 1:
            continue
        other = candidates[0]
        if other["title"] == r["title"]:
            continue
        # Use exact official titles as evidence; shorten only verified phrases.
        label = other["title"]
        for pattern, short in (
            (r"^Gross rental income$", "Gross"),
            (r"^Net rental income \(loss\)$", "Net / loss"),
            (r"^Taxable amount of dividends \(eligible and other than eligible\) from taxable Canadian corporations$", "Eligible + other"),
            (r"^Taxable amount of dividends other than eligible dividends, included on line 12000, from taxable Canadian corporations$", "Included in 12000"),
            (r"^Total support payments received$", "Total"),
            (r"^Taxable amount of support payments received$", "Taxable amount"),
        ):
            if re.fullmatch(pattern, label):
                label = short
                break
        out[r["code"]] = {"title": r["title"], "qualifier": label,
                           "officialFieldTitle": other["title"], "source": other["source"],
                           "sourceNamespace": other["namespace"]}
    return out


def filing_groups(sources):
    documents = [r for k in ("CRA-FORMS", "CRA-PUBLICATIONS") for r in read_source(sources, k)["rows"]]
    links = read_source(sources, "CRA-DOCUMENT-LINKS")["rows"]
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as ex:
        pages = dict(zip(PAGES, ex.map(download, PAGES.values())))
    kind = "CRA-FILING-GROUPS"
    previous = read_source(sources, kind)["rows"] if kind in sources else []
    core = preserve_review(build(documents, links, pages), previous)
    discovered, ambiguous, inactive_links = discover_references(documents, links, pages, core)
    rows = core + discovered
    menu, placements, omitted, related = placement_projection(rows)
    data = {"kind": kind, "source": PAGES["sole"], "rows": rows,
            "profiles": PROFILES, "review": REVIEW, "incomeProfiles": INCOME_PROFILES,
            "roleProfiles": ROLE_PROFILES, "menuVersion": 2,
            "menu": menu, "placements": placements, "libraryOnly": omitted, "relatedProfiles": related,
            "lineSemantics": line_semantics(read_source(sources,"T1")["rows"],
                                            read_source(sources,"T1-EFILE")["rows"]),
            "discovery": {"references": len(discovered), "ambiguousTargets": [list(x) for x in ambiguous],
                          "inactiveReferences": [list(x) for x in inactive_links]},
            "changedRuleCount": sum(r["applicability"] == "source-changed-review" for r in core),
            "scope": "entity-to-document reference graph; conditional applicability only"}
    fingerprint = sha(json.dumps(data, sort_keys=True, ensure_ascii=False).encode())
    return {"kind": kind, "source": PAGES["sole"], "count": len(rows),
            "profileCount": sum(map(len, PROFILES.values())), "reviewCount": len(REVIEW),
            "incomeProfileCount": len(INCOME_PROFILES) - 1,
            "roleProfileCount": len(ROLE_PROFILES), "menuRelationshipCount": len(placements),
            "libraryOnlyCount": len(omitted),
            "coreCount": len(core), "discoveredCount": len(discovered),
            "changedRuleCount": data["changedRuleCount"], "ambiguousTargets": len(ambiguous),
            "inactiveReferences": len(inactive_links),
            "sourceSha256": fingerprint, "data": put("cra-filing-groups.json", data)}
