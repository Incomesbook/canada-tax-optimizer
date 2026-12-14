"""Versioned CRA HTML field and explicitly labelled code inventory.
No inferred tax eligibility; ambiguous prose stays in source-linked review records.
"""
import collections, concurrent.futures, hashlib, html, json, re
from html.parser import HTMLParser
import refresh_catalogues as m
from legal_code_sources import save
from cra_code_sources import XML

class MainText(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True);self.active=False;self.hidden=0;self.parts=[]
    def handle_starttag(self,tag,attrs):
        if tag=='main':self.active=True
        if not self.active:return
        if tag in ('script','style'):self.hidden+=1
        if tag in ('p','br','li','td','th','tr','h1','h2','h3','h4','h5','h6','pre','div','section'):self.parts.append('\n')
    def handle_endtag(self,tag):
        if tag=='main':self.active=False
        if not self.active:return
        if tag in ('script','style'):self.hidden=max(0,self.hidden-1)
        if tag in ('p','li','td','th','tr','h1','h2','h3','h4','h5','h6','pre','div','section'):self.parts.append('\n')
    def handle_data(self,data):
        if self.active and not self.hidden:self.parts.append(data)
    def lines(self):
        return [' '.join(s.split()) for s in ''.join(self.parts).splitlines() if s.strip()]

PAIR=re.compile(r'^\s*<([A-Za-z_][\w.:-]*)>\s*</\1\s*>\s*[.]?\s*(.*)$')
MARK=re.compile(r'^<(/?)([A-Za-z_][\w.:-]*)>\s*$')
CODE=re.compile(r'^(?:[-•]\s*)?([A-Z][A-Z0-9]{0,7}|\d{1,5})\s*(?:[–—-]\s*|=\s*|\s+if\s+|\s+for\s+)(.+)$',re.I)
NUM=re.compile(r'^(?:[-•]\s*)?(\d{2,5})\s+([A-Za-z][^\n]+)$')
REVERSE=re.compile(r'^(?:[-•]\s*)?(.{2,100}?)\s*=\s*([A-Z0-9]{1,8})$')
BOX=re.compile(r'\b(?:slip|summary)\s*,?\s*box\s+(\d{1,5}[A-Z]?)\b',re.I)
OTHER=re.compile(r'^(?:[-•]\s*)?(?:Other Income (?:Amount|Field)|Other information(?: amount| field)?)\s*[–—-]\s*Code\s+(\d{1,5})\b(.*)$',re.I)
def reporting_sections(lines, form):
    """Read explicit enclosing slip/summary and detail markers, not field-name guesses."""
    current = {}
    stack = []
    wanted = re.compile(re.escape(form) + r'[-_ ]?(Slip|Summary)', re.I)
    for i, line in enumerate(lines):
        mark = MARK.fullmatch(line)
        if mark:
            closing, tag = mark.groups()
            match = wanted.fullmatch(tag)
            kind = match.group(1).title() if match else (
                'Detail record' if tag.casefold() == 'detail_record' else '')
            if kind:
                if not closing:
                    if kind in ('Slip','Summary'):
                        stack = [(tag,kind)]
                    elif stack:
                        stack.append((tag,kind))
                elif stack and stack[-1][0] == tag:
                    stack.pop()
                else:
                    # Malformed boundary: don't assign context across it.
                    stack = []
        if PAIR.fullmatch(line) and stack:
            current[i] = ' / '.join(kind for _,kind in stack)
    return current

def direct_slip_code(form, line):
    # Exact form-specific reference, not a cross-reference in prose.
    match = re.fullmatch(r'[-•]?\s*' + re.escape(form) + r'\s+slip\s*,?\s*code\s+(\d{1,5}[A-Z]?)\s*', line, re.I)
    return match.group(1) if match else ''

def official_field_label(field, inline, block, form):
    label = inline or (block[0] if block else '')
    if not label:
        return field
    if label.startswith(('-', '•')):
        # Accept a bulleted title only immediately before a numbered reference.
        candidate = label.lstrip('-• ').strip()
        next_line = block[0] if inline and block else (block[1] if len(block)>1 and not inline else '')
        direct = direct_slip_code(form, next_line) or OTHER.fullmatch(next_line)
        if direct and re.match(r'^[A-Z][A-Za-z0-9 ()/,\-–’]+$', candidate) and not re.match(r'^(?:Indicate|Enter|Report|Include|Use|Refer|Do not|Note|Other information|Other income)\b', candidate, re.I):
            return candidate
        return field
    return label

# Recover only complete, explicitly delimited source enumerations. This extension
# runs after the original parser and only for fields with no existing mappings.
def recovered_values(form, field, block):
    key=(form,field)
    cleaned=[s.lstrip('-–—• ').strip() for s in block]
    entries=[]
    expected=None
    if key in (('T22021','PostSecondaryEducationalSchoolTypeCode'),
               ('T22021','FlyingSchoolClubCourseTypeCode')):
        expected=set('12345' if field.startswith('PostSecondary') else '123456')
        for j,s in enumerate(cleaned):
            z=re.fullmatch(r'([1-6])\.\s+([A-Z].+)',s)
            if z:entries.append((z[1],z[2],j,''))
    elif key==('T5013-FIN','ols:TypeOfPartnershipCode'):
        expected={'01','02','03','08','11','12','13','19'}
        for j,s in enumerate(cleaned):
            z=re.fullmatch(r'(Non tax shelter|Tax Shelter)\s*[-–—]\s*(.+)',s,re.I)
            if not z:continue
            for pair in z[2].split(','):
                v=re.fullmatch(r'\s*(\d{2})\s*=\s*(.+?)\s*',pair)
                if not v:return []
                entries.append((v[1],v[2],j,z[1]))
    elif key==('T5013-FIN','ols8-1:TaxJurisdictionCode'):
        expected=set('AB BC MB NB NL NT NS NU ON PE QC SK YT'.split())
        if not any(re.fullmatch(r'Choose from the following list:?',s,re.I) for s in cleaned):return []
        for j,s in enumerate(cleaned):
            z=re.fullmatch(r'([A-Z]{2})\s+([A-Z].+)',s)
            if z:entries.append((z[1],z[2],j,''))
    elif key==('PART-XVIII','FilerCategory'):
        fi=any(re.fullmatch(r'Enter one of the following code[s]? to identify the filer category of the reporting financial institution:',s,re.I) for s in cleaned)
        sponsor=any(re.fullmatch(r'Enter the filer category of the sponsor:',s,re.I) for s in cleaned)
        if fi==sponsor:return []
        expected={'F602','F605','F610'} if fi else {'F607'}
        for j,s in enumerate(cleaned):
            z=re.fullmatch(r'(F\d{3})\s+for\s+(.+)',s)
            if z:entries.append((z[1],z[2],j,'Reporting FI' if fi else 'Sponsor'))
    elif key==('PART-XVIII','ClosedClientAccountIndicator'):
        expected={'Y','N'}
        for j,s in enumerate(cleaned):
            z=re.fullmatch(r'Enter ([YN]) for (.+?)[;.]?',s)
            if z:entries.append((z[1],z[2],j,''))
    if not expected or {x[0] for x in entries}!=expected or len(entries)!=len(expected):
        return []
    return entries

def unresolved_domain(field, block):
    """An evidence-linked input classification, not a resolved external code list."""
    for s in block:
        if re.search(r'\bISO\s*4217\b',s,re.I):
            return dict(kind='external-standard',standard='ISO 4217',evidence=s[:300])
    for s in block:
        if re.search(r'\bISO\s*\)?\s*3166\b',s,re.I):
            alpha=re.search(r'(?:alpha[\s-]*([23])|([23])\s+alpha(?:betic)?)',s,re.I)
            standard='ISO 3166'+(' alpha-'+(alpha[1] or alpha[2]) if alpha else '')
            return dict(kind='external-standard',standard=standard,evidence=s[:300])
    for s in block:
        if re.search(r'postal code|zip code',s,re.I) and re.search(r'postal|pstl|postcode|zip',field,re.I):
            return dict(kind='formatted-input',format='postal-address',evidence=s[:300])
        if re.search(r'area code',s,re.I) and re.search(r'area',field,re.I):
            return dict(kind='formatted-input',format='telephone-area-code',evidence=s[:300])
        if re.search(r'enter dollars and cents|Format\s+N{3,}\.NN',s,re.I) and re.search(r'amount|amt',field,re.I):
            return dict(kind='formatted-input',format='monetary-amount',evidence=s[:300])
        if re.search(r'free text field',s,re.I):
            return dict(kind='free-text',evidence=s[:300])
        if re.search(r'NAICS Code \(North American Industrial Classification System\)',s,re.I):
            return dict(kind='external-catalogue',catalogue='NAICS',evidence=s[:300])
        if field=='ccms:FieldCode' and re.search(r'\bGIFI code\b',s,re.I):
            return dict(kind='external-catalogue',catalogue='GIFI',evidence=s[:300])
        if field=='ccms:FieldCode' and re.search(r'\bline number\b.*\bSchedule\s+\d+\b',s,re.I):
            return dict(kind='schedule-line-reference',evidence=s[:300])
    for s in block:
        if re.search(r'Canadian province or territory.*(?:state in the USA|US state|foreign country sub-division)',s,re.I) and re.search(r'prov|province',field,re.I):
            return dict(kind='jurisdiction-input',evidence=s[:300])
        if re.search(r'\b(?:refer to|see)\s+(?:the\s+)?(?:T\d{3,5}\s+Guide|guide for (?:list|details))',s,re.I):
            return dict(kind='external-guide',evidence=s[:300])
    return dict(kind='review-required')

# T4068 lists Schedule 50 lines separately from slip boxes 004 and 002.
# These are guide codes. Never synthesize a two-character filing value.
S50_TYPE = 'ols50:Schedule50PartnerTypeCode'
S50_STATUS = 'ols50:Schedule50PartnerCode'
S50_FIELDS = {S50_TYPE: ('105', 'Type of partner'), S50_STATUS: ('106', 'Partner code')}


def schedule50_guide(raw):
    parser = MainText()
    parser.feed(raw.decode('utf-8-sig'))
    parser.close()
    lines = parser.lines()

    def anchor(pattern):
        hits = [i for i, line in enumerate(lines) if re.fullmatch(pattern, line, re.I)]
        if len(hits) != 1:
            raise ValueError('T4068 missing or ambiguous heading: ' + pattern)
        return hits[0]

    revision = lines[anchor(r'T4068\(E\) Rev\. \d+')]
    start = anchor(r'Line 105 [–—-] Type of partner')
    middle = anchor(r'Line 106 [–—-] Partner code')
    end = anchor(r'Partner code for retired partner')
    types, statuses = lines[start+1:middle], lines[middle+1:end]
    if not (start < middle < end and types and statuses
            and types[0] == 'To identify the type of partner, enter one of the following codes:'
            and statuses[0] == 'To identify the status of the partner within the partnership, enter one of the following codes:'
            and re.fullmatch(r'If you are entering code ["“]4["”] on line 106 for a nominee, .+, leave line 105 blank\.', types[-1])):
        raise ValueError('T4068 Schedule 50 guide scope or blank-line rule changed')

    def pairs(block, expected, context=''):
        out = {}
        for code, label in zip(block[::2], block[1::2], strict=True):
            if code in out or not label.startswith('for ') or not label[4:].strip():
                raise ValueError('T4068 ambiguous code or missing label')
            out[code] = (label[4:].strip(), context)
        if set(out) != expected:
            raise ValueError('T4068 unexpected partner codes in ' + (context or 'line 106'))
        return out

    divider = types.index('Non-residents of Canada')
    if types[1:3] != ['Residents of Canada', 'Codes:'] or types[divider+1] != 'Codes:':
        raise ValueError('T4068 residency groups changed')
    resident = pairs(types[3:divider], {'1','2','3','4','10'}, types[1])
    foreign = pairs(types[divider+2:-1], set('56789'), types[divider])
    status = pairs(statuses[1:], set('0123456'))
    return {
        'source': m.URLS['T5013'], 'revision': revision, 'sha256': m.sha(raw),
        'values': {S50_TYPE: resident | foreign, S50_STATUS: status},
        'blankRule': {'line': '105', 'whenLine': '106', 'equals': '4', 'evidence': types[-1]},
    }


def schedule50_values(guide, field, label, block):
    line, name = S50_FIELDS[field]
    text = [re.sub(r'^[-–—•]\s*', '', s).casefold() for s in block]
    if (label.casefold() != name.casefold() or text.count('2 numeric characters') != 1
            or text.count('refer to the t4068 guide for details on the ' + name.casefold()) != 1):
        raise ValueError('T5013-FIN Schedule 50 line ' + line + ' specification changed')
    return sorted(guide['values'][field].items(), key=lambda item: int(item[0]))


def parse_page(item,xsd_index,guide=None):
    url=item['source'];year=item['table'];form=item['code'];raw=m.download(url)
    parser=MainText();parser.feed(raw.decode('utf-8-sig'));parser.close();lines=parser.lines()
    if not lines:raise ValueError('empty main '+form)
    revision=next((s for s in lines if re.match(r'20\d{2}V\d+\s*[-–—]',s,re.I)),'')
    # A complete scan of line-start paired XML field markers. Structural markers are
    # separately counted; prose references do not become field definitions.
    marks=[(i,PAIR.fullmatch(s)) for i,s in enumerate(lines) if PAIR.fullmatch(s)]
    if not marks:raise ValueError('no paired field markers '+form+' '+year)
    sections=reporting_sections(lines,form)
    rows=[];contexts=[];seen=collections.Counter();ambiguous=0
    for n,(i,match) in enumerate(marks):
        field=match[1];end=marks[n+1][0] if n+1<len(marks) else len(lines)
        block=[]
        for t in lines[i+1:end]:
            if MARK.fullmatch(t) or re.match(r'^(?:Name specific acceptable characters|Page details)$',t,re.I):break
            block.append(t)
        original_label=match[2] or (block[0] if block else '')
        if not original_label or original_label.startswith('-'):original_label=field
        label=official_field_label(field,match[2],block,form)
        seen[field]+=1;occ=str(seen[field])
        ns='CRA:HTML:'+year+':'+form
        boxes=[]
        values=[]
        direct_codes=[]
        def add(code,title,kind,line):
            if not title.strip():return
            values.append((code,title.strip(),kind,line))
        # Deliberately conservative: list labels and direct box/other-income field
        # mappings only; do not turn numbers from explanations into code values.
        is_code=bool(re.search(r'code|indicator|type|status|category|exempt',field+' '+original_label,re.I))
        in_list=False
        for j,t in enumerate(block):
            if re.search(r'choose from the following list|use the following abbreviations|following codes|following values',t,re.I):in_list=True
            if re.match(r'^(?:Note:|Example:)',t,re.I):in_list=False
            if z:=OTHER.fullmatch(t):add(z[1],label,'other-income-code',j);continue
            if c:=direct_slip_code(form,t):direct_codes.append((c,j))
            if z:=BOX.search(t):
                # Only direct field reporting references, not arbitrary cross-box mentions.
                if re.match(r'^(?:-\s*)?(?:[A-Z0-9 -]+)?(?:slip|summary)\s*,?\s*box\s+',t,re.I):
                    boxes.append(z[1]);continue
            if not (is_code or in_list):continue
            if z:=REVERSE.fullmatch(t):add(z[2],z[1],'labelled-value',j)
            elif z:=CODE.fullmatch(t):
                if z[1].isdigit() or z[1].isupper():add(z[1],z[2],'labelled-value',j)
            elif in_list and (z:=NUM.fullmatch(t)):add(z[1],z[2],'labelled-value',j)
        for c in dict.fromkeys(boxes):add(c,label,'box',-1)
        # Append new mappings AFTER the original sequence: table occurrence IDs
        # of existing values must not shift when the parser recognizes more codes.
        for c,j in direct_codes:
            if not any(v[0]==c and v[2]=='other-income-code' for v in values):
                add(c,label,'other-income-code',j)
        recovered_context={}
        if is_code and not values:
            for c,t,j,scope in recovered_values(form,field,block):
                add(c,t,'labelled-value',j)
                recovered_context[c]=scope
        s50 = form == 'T5013-FIN' and field in S50_FIELDS and guide is not None
        if s50:
            if values or seen[field] != 1:
                raise ValueError('ambiguous Schedule 50 definition: ' + field)
            for code, (title, context) in schedule50_values(guide, field, label, block):
                add(code, title, 'labelled-value', -1)
                recovered_context[code] = context
        refs=xsd_index.get((year,field),[])
        base=dict(source=url,edition=year,form=form,field=field,fieldPath=field,fieldOccurrence=occ,revision=revision,reportingSection=sections.get(i,''),scope='HTML technical specification; reporting metadata, not independent tax eligibility')
        rules=[t for t in block if re.search(r'\b(?:code|box|exempt|valid|year|only|required|must|choose|refer|guide|do not|cannot|not accepted)\b',t,re.I)]
        # Store short direct field labels and code definitions, plus source-linked
        # rule inventory; the official page remains the authority for full wording.
        domain=unresolved_domain(field,block) if is_code and not values else None
        rows.append(dict(base,namespace=ns+':FIELD',code=field,title=label[:500],table=occ,description='Field occurrence '+occ+'; '+str(len(rules))+' rule lines; '+str(len(values))+' explicit mappings',boxReferences=list(dict.fromkeys(boxes)),ruleCount=len(rules),xsdCandidateCount=len(refs),inputDomain=domain))
        if s50:
            rows[-1]['guideLine'] = S50_FIELDS[field][0]
            if field == S50_TYPE:
                rows[-1]['leaveBlankWhen'] = guide['blankRule']
        for seq,(c,t,kind,j) in enumerate(values,1):
            candidates=sorted(set(r['namespace']+'|'+r['table'] for r in refs if r['code']==c)) if kind=='labelled-value' else []
            rows.append(dict(base,namespace=ns+':'+kind.upper()+':'+field,code=c,title=t[:500],table=occ+':'+str(seq),description='Field '+field+'; '+kind+'; '+label[:300],valueContext=recovered_context.get(c,''),xsdCandidates=candidates,matchStatus='same-edition exact field-name/value candidate' if candidates else 'not matched; review source'))
            if s50:
                rows[-1].update(guideLine=S50_FIELDS[field][0], source=guide['source'],
                                guideRevision=guide['revision'], specificationSource=url,
                                matchStatus='T4068 guide value only; wire encoding unverified',
                                xsdCandidates=[])
                if field == S50_STATUS and c == guide['blankRule']['equals']:
                    rows[-1]['requiresBlankLine'] = guide['blankRule']['line']
        if is_code and not values:
            ambiguous+=1
            contexts.append(dict(field=field,occurrence=occ,ruleCount=len(rules),reason='no conservative explicit label/value mapping; see official page',inputDomain=domain,guideReferences=sorted(set(x for t in block for x in re.findall(r'\b(?:T|RC|NR)\d{3,5}\b',t)))))
    if form == 'T5013-FIN' and guide is not None and any(seen[f] != 1 for f in S50_FIELDS):
        raise ValueError('T5013-FIN missing Schedule 50 field ' + year)
    return rows,dict(form=form,edition=year,url=url,sha256=m.sha(raw),bytes=len(raw),revision=revision,mainLines=len(lines),pairedFields=len(marks),standaloneMarkers=sum(bool(MARK.fullmatch(t)) for t in lines),unresolvedCodeFields=ambiguous,unresolved=contexts,explicitRows=len(rows)-len(marks))
# Human-facing labels; retain raw identifiers and every source record.
# Source-scoped display context, never a new tax classification.
# The qualifiers distinguish officially documented reporting sections and fields.
ACCOUNT_CONTEXT = {
    'AccountHolderTypeCode': 'Account holder type',
    'AccountNumberType': 'Account number type',
    'ClientAccountNumberTypeCode': 'Client account number type',
    'AddressType': 'Address type',
    'ControllingPersonType': 'Controlling person type',
    'DocumentTypeCode': 'Document type',
    'IndividualNameType': 'Individual name type',
    'NoTINReasonCode': 'Reason for missing TIN',
    'OrganizationAccountHolderTypeCode': 'Organization account holder type',
    'OrganizationNameType': 'Organization name type',
    'PaymentType': 'Payment type',
    'ReportingFINameType': 'Reporting financial institution name type',
    'SummaryReportTypeCode': 'Summary report type',
}
SLIP_SUMMARY = {
    'T4E': (
        {'ben_pay_amt','empt_supt_amt','itx_ddct_amt','qc_itx_ddct_amt','regu_oth_ben_amt','tx_tuit_amt'},
        {'tot_ben_amt','tot_empt_supt_amt','tot_itx_amt','tot_qc_itx_amt','tot_regu_oth_amt','tot_tx_tuit_amt'}),
    'T5013': (
        {'CapitalGainLossAmount','LimitedPartnerBusinessIncomeAmount','NetBusinessIncomeAmount'},
        {'TotalCapitalGainLossAmount','TotalLimitedPartnerBusinessIncomeAmount','TotalNetBusinessIncomeAmount'}),
}
FIN_CONTEXT = {
    'ols130:InfoOnBorrowingsRelationshipCode': 'Borrowings',
    'ols130:InfoOnLoansRelationshipCode': 'Loans',
    'ols74:CalculationPropertyDescriptionCode': 'ITC calculation',
    'ols74:ITCRecapturePropertyDescriptionCode': 'ITC recapture',
    'ols74:ITCRecoveryTaxPropertyDescriptionCode': 'ITC recovery tax',
    'ols75:CalculationPropertyDescriptionCode': 'ITC calculation',
    'ols75:RecapturePropertyDescriptionCode': 'ITC recapture',
    'ols76:CalculationUseAssetCode': 'ITC calculation',
    'ols76:RecaptureUseAssetCode': 'ITC recapture',
    'ols78:ExpenditureDescriptionCode': 'Expenditure',
    'ols78:TaxDescriptionCode': 'Tax',
    'ols77:CEPropAssetCode': 'ITC calculation',
    'ols77:CERecapturePropertyAssetCode': 'ITC recapture',
}
def presentation_context(r):
    form, field = r.get('form',''), r.get('field','')
    if form in ('PART-XVIII','PART-XIX'):
        if form=='PART-XVIII':
            if field=='FilerCategory':return 'Filer category'
            if field=='ClosedClientAccountIndicator':return 'Closed client account indicator'
        return ACCOUNT_CONTEXT.get(field,'')
    if form == 'PARTXX':
        return {'NameType':'Name type','legalAddressType':'Legal address type'}.get(field,'')
    if form in ('PRPP','RRSPRRIF'):
        return {'SlipReportTypeCode':'Slip report type','SummaryReportTypeCode':'Summary report type'}.get(field,'')
    if form in SLIP_SUMMARY:
        slip, summary = SLIP_SUMMARY[form]
        if field in slip:return 'Slip'
        if field in summary:return 'Summary'
    if form == 'T5008':
        return {'dsps_cusip_cd':'Box 18','rcv_cusip_cd':'Box 24'}.get(field,'')
    if form == 'T5013-FIN':
        if field in S50_FIELDS and r.get('guideLine'):
            return 'Schedule 50 · Line ' + r['guideLine']
        schedule=re.match(r'^ols(\d+):',field)
        if schedule:
            return 'Schedule '+schedule[1]+(' · '+FIN_CONTEXT[field] if field in FIN_CONTEXT else '')
    return ''

def presentation_rows(rows):
    def key(r):
        return tuple(r.get(k) for k in ('edition','form','fieldPath','fieldOccurrence'))
    def human(s,r):
        s=str(s or '').strip()
        if not s or s in (r.get('field'),r.get('fieldPath')) or re.search(r'^(?:CRA:|schema/)|\.xsd(?:$|/)|\b[A-Za-z0-9]+_[A-Za-z0-9_]+\b|^[a-z]+[A-Z][A-Za-z0-9]*$',s):
            return ''
        return s
    mappings=collections.defaultdict(set)
    explicit_fields={key(r) for r in rows if ':LABELLED-VALUE:' in r['namespace']}
    for r in rows:
        parts=r['namespace'].split(':')
        if len(parts)>4 and parts[4] in ('BOX','OTHER-INCOME-CODE'):
            label=human(r.get('title'),r)
            if label:mappings[key(r)].add(label)
    for r in rows:
        parts=r['namespace'].split(':')
        kind=parts[4] if len(parts)>4 else ''
        name=human(r.get('title'),r)
        code='' if kind=='FIELD' else str(r.get('code',''))
        if kind=='BOX':code='Box '+code
        elif kind=='OTHER-INCOME-CODE':code='Code '+code
        code=human(code,r)
        label=human(str(r.get('description','')).split(';')[-1],r) if kind!='FIELD' else name
        human_field= presentation_context(r) if (r.get('form'),r.get('field')) in {('PART-XVIII','FilerCategory'),('PART-XVIII','ClosedClientAccountIndicator')} else ''
        if r.get('form') == 'T5013-FIN' and r.get('field') in S50_FIELDS and r.get('guideLine'):
            human_field = S50_FIELDS[r['field']][1]
        if human_field:
            label=human_field
            if kind=='FIELD':name=human_field
        duplicate=kind=='FIELD' and (name in mappings.get(key(r),set()) or bool(r.get('boxReferences')) or bool(human_field and key(r) in explicit_fields))
        visible=bool(code or name) and not duplicate
        reason='official-label' if visible else 'represented-by-numbered-field' if duplicate else 'machine-only-identifier'
        r['presentation']={'version':1,'code':code,'title':name+(' ('+r['valueContext']+')' if name and r.get('valueContext') else ''),'fieldTitle':label,'groupContext':presentation_context(r),'rowContext':r.get('reportingSection',''),'visible':visible,'reason':reason}
    return rows

def specifications(k, t4068=None):
    guide = schedule50_guide(t4068 if t4068 is not None else m.download(m.URLS['T5013']))
    raw=m.download(XML)
    items=inventory_rows(raw)
    xsd_bytes=(m.DATA/'cra-xsd.json').read_bytes();oldx=json.loads(xsd_bytes)['rows']
    xsd_index=collections.defaultdict(list)
    for r in oldx:
        year=r['archive'].split(':')[1]
        for field in set(re.findall(r'/element:([^/\[]+)\[',r['fieldPath'])):
            xsd_index[(year,field)].append(r)
    rows=[];coverage=[];failures=[]
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as ex:
        futures={ex.submit(parse_page,x,xsd_index,guide):x for x in items}
        for f in concurrent.futures.as_completed(futures):
            x=futures[f]
            try:
                rr,c=f.result();rows.extend(rr);coverage.append(c)
            except Exception as e:failures.append((x['table'],x['code'],str(e)))
    if failures:raise ValueError('HTML page failures: '+repr(failures))
    if len(coverage)!=len(items):raise ValueError('page coverage')
    coverage.sort(key=lambda x:(x['edition'],x['form']))
    rows.sort(key=lambda x:(x['namespace'],x['code'],x['table']))
    if len(rows)!=sum(x['pairedFields']+x['explicitRows'] for x in coverage):raise ValueError('row coverage')
    if not any(p['form'] == 'T5013-FIN' for p in coverage):
        raise ValueError('T5013-FIN missing from specification index')
    presentation_rows(rows)
    guide_meta = {k: v for k, v in guide.items() if k != 'values'}
    return save(k,XML,raw,rows,schedule50Guide=guide_meta,presentationVersion=1,presentationVisibleCount=sum(r['presentation']['visible'] for r in rows),pages=coverage,scope='All indexed HTML pages scanned; line-start paired fields and conservative explicit mappings. Unresolved prose, structural markers, external guides and unmatched XSD fields are not claimed complete.',xsdDependencySha256=m.sha(xsd_bytes),pageCount=len(coverage),fieldCount=sum(x['pairedFields'] for x in coverage),explicitCount=sum(x['explicitRows'] for x in coverage),unresolvedCount=sum(x['unresolvedCodeFields'] for x in coverage),inputDomainSummary=dict(collections.Counter(u['inputDomain']['kind'] for x in coverage for u in x['unresolved'])))
def inventory_rows(raw):
    items={}
    for u,title in m.links(raw,XML):
        z=re.search(r'/([^/]+)-(\d{4})\.html$',u)
        if not z or not re.match(r'^\d{4}\s*:',title) or not (re.search(r'/t619-\d{4}/',u) or z[1]=='t619'):continue
        key=(z[2],z[1].upper())
        if key in items and items[key]['source']!=u:raise ValueError('duplicate edition')
        items[key]=dict(source=u,table=z[2],code=z[1].upper())
    if len(items)<61:raise ValueError('index coverage')
    return list(items.values())
