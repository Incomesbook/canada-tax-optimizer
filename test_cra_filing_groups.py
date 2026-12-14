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

    def test_discovery_exact_official_links_and_deduplication(self):
        docs, pages = self.inputs()
        doc={"documentKind":"form","code":"T999","title":"Official T999",
             "source":f.PAGES["sole"].split("/services/")[0]+"/services/forms-publications/forms/t999.html","archived":False}
        docs.append(doc)
        prefix=doc["source"].split("www.canada.ca")[1]
        pages["sole"]=pages["sole"].replace(b"</main>",(f'<h2>Reporting</h2><a href="{prefix}">T999</a><a href="{doc["source"]}#a">T999 again</a><a href="https://example.com{prefix}">Fake</a></main>').encode())
        core=f.build(docs,[],pages)
        rows,amb,inactive=f.discover_references(docs,[],pages,core)
        hit=[r for r in rows if r["profile"]=="sole" and r["code"]=="T999"]
        self.assertEqual(len(hit),1)
        self.assertEqual(hit[0]["applicability"],"unreviewed-source-reference")
        self.assertEqual(len(hit[0]["references"]),2)
        self.assertTrue(all(r["section"]=="Reporting" for r in hit[0]["references"]))
        self.assertEqual(amb,[])
        self.assertEqual(inactive,[])
        tree=f.menu_projection(core+rows)
        reference=next(g for g in tree['sole'] if g['id']=='referenced-form')
        self.assertEqual(reference['sections'][0]['title'],'Reporting')
        self.assertEqual(reference['sections'][0]['documents'][0]['codes'],['T999'])
        cancelled=[{**d,'title':'CANCELLED '+d['title']} if d['code']=='T999' else d for d in docs]
        rows,amb,inactive=f.discover_references(cancelled,[],pages,core)
        self.assertFalse(any(r['code']=='T999' for r in rows))
        self.assertTrue(inactive)
        docs.append({**doc,"code":"T998"})
        rows,amb,inactive=f.discover_references(docs,[],pages,core)
        self.assertFalse(any(r["code"] in ("T999","T998") for r in rows))
        self.assertTrue(amb)

    def test_projection_merges_only_explicit_alternatives_and_keeps_all_rows(self):
        docs,pages=self.inputs()
        rows=f.build(docs,[],pages)
        tree=f.menu_projection(rows)
        keys=[k for groups in tree.values() for g in groups for n in g["documents"] for k in n["rowKeys"]]
        self.assertEqual(len(keys),len(rows))
        self.assertEqual(set(keys),{f.row_key(r) for r in rows})
        gst=next(g for g in tree["sole"] if g["id"]=="gst-hst")
        self.assertEqual([n["codes"] for n in gst["documents"]],[["RT"],["GST34","GST62"]])
        with self.assertRaises(ValueError): f.menu_projection(rows+[rows[0]])

    def test_review_baseline_is_not_silently_reapproved(self):
        docs,pages=self.inputs()
        old=f.preserve_review(f.build(docs,[],pages),[])
        current=f.build(docs,[],pages)
        current[0]["evidenceSha256"]="changed"
        changed=f.preserve_review(current,old)
        self.assertEqual(changed[0]["applicability"],"source-changed-review")
        new=f.build(docs,[],pages)
        new[0]["evidenceSha256"]="changed"
        self.assertEqual(f.preserve_review(new,changed)[0]["applicability"],"source-changed-review")
        self.assertEqual(f.preserve_review(f.build(docs,[],pages),changed)[0]["applicability"],"conditional-review")

    def test_income_reporting_actor_and_special_trusts(self):
        docs,pages=self.inputs()
        rows=f.build(docs,[],pages)
        by={(r["profile"],r["code"]):r for r in rows}
        self.assertEqual(sum(map(len,f.PROFILES.values())),66)
        self.assertEqual(len(f.REVIEW),24)
        self.assertEqual(len(f.INCOME_PROFILES)-1,12)
        self.assertEqual(by["income-salary","T4"]["reportingActor"],"recipient")
        self.assertEqual(by["income-salary","TD1"]["reportingActor"],"taxpayer")
        self.assertEqual(by["sole","T4"]["reportingActor"],"issuer")
        self.assertIn("capital account",by["income-gain","T5008"]["condition"])
        self.assertIn("income account",by["income-business","T5008"]["condition"])
        self.assertEqual(by["income-pension","T4A(P)"]["documentKind"],"slip-family")
        for profile,code in (("rca-trust","T3-RCA"),("athlete-trust","T3ATH-IND"),("environmental-trust","T3M")):
            self.assertIn((profile,code),by)
            self.assertNotIn((profile,"T3RET"),by)
        self.assertIn(("charity","T3010"),by)
        self.assertNotIn(("charity","T2"),by)
        self.assertEqual(by["npo","T1044"]["applicability"],"conditional-review")

    def test_canonical_axis_placement_preserves_all_conditions(self):
        docs, pages = self.inputs()
        rows = f.build(docs, [], pages)
        extra = {**rows[0], "code":"T999", "relationship":"direct-official-link",
                 "group":"referenced-form", "applicability":"unreviewed-source-reference"}
        rows.append(extra)
        tree, placements, library, related = f.placement_projection(rows)
        nodes = [(p,g["id"],n) for p,gs in tree.items() for g in gs for n in g["documents"]]
        keys = [k for _,_,n in nodes for k in n["rowKeys"]]
        self.assertEqual(len(keys),len(set(keys)))
        self.assertEqual(set(keys),set(placements))
        self.assertEqual(set(keys)|set(library),{f.row_key(r) for r in rows})
        self.assertEqual(len(library),2)  # NAICS and unreviewed link
        for code, destination in (("T2125","income-business"),("T776","income-rental"),
                                  ("T5","income-shared"),("T5008","income-shared"),
                                  ("T1135","role-foreign"),("TD1","role-employee")):
            hits = [(p,n) for p,g,n in nodes if code in n["codes"]]
            self.assertEqual(len(hits),1)
            self.assertEqual(hits[0][0],destination)
        self.assertEqual({(p,n["actor"]) for p,g,n in nodes if "T4" in n["codes"]},
                         {("role-issuer","issuer"),("income-salary","recipient")})
        self.assertEqual(len([n for p,g,n in nodes if p=="role-registrant" and n["codes"]==["GST34","GST62"]]),1)
        self.assertNotIn("T776",[c for p,g,n in nodes if p=="sole" for c in n["codes"]])
        self.assertTrue(any(x["profile"]=="income-shared" for x in related["income-dividend"]))
        self.assertEqual([n["codes"] for p,g,n in nodes if p=="rca-trust"],[["T3-RCA"]])
        with self.assertRaises(ValueError):
            f.placement_projection(rows+[rows[0]])

    def test_line_semantics_joins_official_scope_without_merging_codes(self):
        t1=[{"namespace":"CRA:T1","code":c,"title":"Rental income"} for c in ("12599","12600")]
        efile=[{"namespace":"CRA:RC4018:EFILE:Page 3 of the return","code":c,"title":t,"source":"official"}
               for c,t in (("12599","Gross rental income"),("12600","Net rental income (loss)"))]
        result=f.line_semantics(t1,efile)
        self.assertEqual(result["12599"]["qualifier"],"Gross")
        self.assertEqual(result["12600"]["qualifier"],"Net / loss")
        self.assertEqual(result["12599"]["title"],"Rental income")
        self.assertEqual(result["12600"]["officialFieldTitle"],"Net rental income (loss)")
        self.assertNotIn("12599",f.line_semantics(t1,efile+[efile[0]]))
        self.assertEqual(f.line_semantics(t1,[{**r,"namespace":"other"} for r in efile]),{})



    def test_human_form_presentation_keeps_raw_identity_and_editions(self):
        from cra_html_sources import presentation_rows
        base=dict(form='T4A',edition='2026',field='vtrn_ben_amt',fieldPath='vtrn_ben_amt',fieldOccurrence='1',description='Field vtrn_ben_amt; box; Veteran’s benefit')
        rows=[dict(base,namespace='CRA:HTML:2026:T4A:BOX:vtrn_ben_amt',code='128',title='Veteran’s benefit'),
              dict(base,namespace='CRA:HTML:2026:T4A:FIELD',code='vtrn_ben_amt',title='Veteran’s benefit',boxReferences=['128']),
              dict(base,edition='2027',namespace='CRA:HTML:2027:T4A:OTHER-INCOME-CODE:vtrn_ben_amt',code='127',title='Veteran’s benefit'),
              dict(base,namespace='CRA:HTML:2026:T4A:FIELD',code='vtrn_ben_amt',title='vtrn_ben_amt',fieldOccurrence='2')]
        original=[r.copy() for r in rows]
        presentation_rows(rows)
        self.assertEqual(len(rows),4)
        self.assertEqual(rows[0]['presentation']['code'],'Box 128')
        self.assertEqual(rows[2]['presentation']['code'],'Code 127')
        self.assertFalse(rows[1]['presentation']['visible'])
        self.assertFalse(rows[3]['presentation']['visible'])
        self.assertEqual([{k:v for k,v in r.items() if k!='presentation'} for r in rows],original)



    def test_contextual_display_qualifiers_are_scoped(self):
        from cra_html_sources import presentation_context
        cases=[
            ('T4E','ben_pay_amt','Slip'),('T4E','tot_ben_amt','Summary'),
            ('T5013','CapitalGainLossAmount','Slip'),('T5013','TotalCapitalGainLossAmount','Summary'),
            ('T5008','dsps_cusip_cd','Box 18'),('T5008','rcv_cusip_cd','Box 24'),
            ('PART-XIX','AccountHolderTypeCode','Account holder type'),
            ('PART-XIX','SummaryReportTypeCode','Summary report type'),
            ('T5013-FIN','ols100:NilIndicator','Schedule 100'),
            ('T5013-FIN','ols74:ITCRecoveryTaxPropertyDescriptionCode','Schedule 74 · ITC recovery tax'),
            ('UNRELATED','tot_ben_amt','')]
        for form,field,want in cases:
            with self.subTest(form=form,field=field):
                self.assertEqual(presentation_context({'form':form,'field':field}),want)



    def test_reporting_section_is_explicit_and_efile_scope_is_source_heading(self):
        from cra_html_sources import reporting_sections
        from cra_code_sources import efile_presentation
        lines=['<AGR-1Slip>','<Detail_Record>','<a></a>','</Detail_Record>',
               '<b></b>','</AGR-1Slip>','<c></c>','<AGR-1Summary>',
               '<d></d>','</AGR-1Summary>','<e></e>']
        self.assertEqual(reporting_sections(lines,'AGR-1'),{2:'Slip / Detail record',4:'Slip',8:'Summary'})
        self.assertEqual(reporting_sections(lines,'T4'),{})
        row={'code':'8290','title':'Reserves deducted last year','description':'Line numbers used on SFD type 03 – Professional activities (Form T2125) · T2125 · N'}
        self.assertEqual(efile_presentation(row)['rowContext'],'Professional activities')
        row['description']='Unrelated text'
        self.assertEqual(efile_presentation(row)['rowContext'],'')



    def test_bulleted_official_title_and_direct_slip_code(self):
        from cra_html_sources import official_field_label, direct_slip_code
        field='cntrbr_prr_pspp_cnamt'
        title='Contributor RPP Past Service pre-1990 contributions'
        for ref in ('-T4A slip, code 126','- Other information amount - code 126'):
            self.assertEqual(official_field_label(field,'',['- '+title,ref],'T4A'),title)
        self.assertEqual(official_field_label(field,'',['- Indicate the amount','-T4A slip, code 126'],'T4A'),field)
        self.assertEqual(official_field_label(field,'',['- '+title,'Unrelated text'],'T4A'),field)
        self.assertEqual(direct_slip_code('T4A','-T4A slip, code 126'),'126')
        self.assertEqual(direct_slip_code('T4','-T4A slip, code 126'),'')
        self.assertEqual(direct_slip_code('T4A','Refer to T4A slip, code 126'),'')
        self.assertEqual(direct_slip_code('T4A','-T4A slip, code 126 and 032'),'')



    def test_appending_slip_codes_preserves_existing_value_ids(self):
        from cra_html_sources import parse_page
        from unittest.mock import patch
        page='<main><p>&lt;T4ASlip&gt;</p><p>&lt;code_field&gt;&lt;/code_field&gt; Code field</p><p>-T4A slip, code 126</p><p>1 - Yes</p><p>- T4A slip, box 032</p><p>&lt;/T4ASlip&gt;</p></main>'
        item={'source':'https://www.canada.ca/test.html','table':'2026','code':'T4A'}
        with patch('cra_html_sources.m.download',return_value=page.encode()):
            rows,_=parse_page(item,{})
        values=[(r['code'],r['table']) for r in rows if not r['namespace'].endswith(':FIELD')]
        self.assertEqual(values,[('1','1:1'),('032','1:2'),('126','1:3')])



    def test_recovered_complete_enumerations_and_domains(self):
        from cra_html_sources import recovered_values, unresolved_domain
        block=['- Required, 1 numeric from 1 to 5','1. University','2. College','3. Other school','4. Certified school','5. Flying school or club']
        self.assertEqual([x[0] for x in recovered_values('T22021','PostSecondaryEducationalSchoolTypeCode',block)],list('12345'))
        self.assertEqual(recovered_values('T22021','PostSecondaryEducationalSchoolTypeCode',block[:-1]),[])
        self.assertEqual(recovered_values('OTHER','PostSecondaryEducationalSchoolTypeCode',block),[])
        partnership=['- Non tax shelter - 01=General partnership, 02=Limited partnership, 03=Limited liability partnership, 08=Investment club','- Tax Shelter – 11=General partnership, 12=Limited partnership, 13=Co-ownership, 19=Other']
        r=recovered_values('T5013-FIN','ols:TypeOfPartnershipCode',partnership)
        self.assertEqual(len(r),8)
        self.assertEqual(r[0][3],'Non tax shelter')
        self.assertEqual(r[4][3],'Tax Shelter')
        self.assertEqual(unresolved_domain('CountryCode',['Enter the ISO 3166-1 alpha 2 country code'])['standard'],'ISO 3166 alpha-2')
        self.assertEqual(unresolved_domain('currCode',['ISO 4217 Alpha-3 code list'])['standard'],'ISO 4217')
        self.assertEqual(unresolved_domain('cntry_cd',['Use the 3 alphabetic country codes as outlined in the International Standard (ISO) 3166'])['standard'],'ISO 3166 alpha-3')
        self.assertEqual(unresolved_domain('pstl_cd',['Enter the postal code'])['kind'],'formatted-input')
        self.assertEqual(unresolved_domain('unknown',['Required 3 numeric'])['kind'],'review-required')



    def test_part_xviii_filer_scopes_and_clean_group_labels(self):
        from cra_html_sources import recovered_values, presentation_rows
        fi=['– Enter one of the following code to identify the filer category of the reporting financial institution:','– F602 for Registered Deemed-Compliant FFI','– F605 for Qualified Intermediary','– F610 for Withholding Agent']
        sponsor=['– Enter the filer category of the sponsor:','– F607 for Sponsoring Entity']
        self.assertEqual([(x[0],x[3]) for x in recovered_values('PART-XVIII','FilerCategory',fi)],[('F602','Reporting FI'),('F605','Reporting FI'),('F610','Reporting FI')])
        self.assertEqual([(x[0],x[3]) for x in recovered_values('PART-XVIII','FilerCategory',sponsor)],[('F607','Sponsor')])
        self.assertEqual(recovered_values('PART-XVIII','FilerCategory',fi+sponsor),[])
        self.assertEqual(recovered_values('PART-XVIII','FilerCategory',sponsor[1:]),[])
        base={'form':'PART-XVIII','edition':'2026','field':'FilerCategory','fieldPath':'FilerCategory','fieldOccurrence':'2'}
        rows=[dict(base,namespace='CRA:HTML:2026:PART-XVIII:FIELD',code='FilerCategory',title='– Required, 4 characters, must be upper case'),
              dict(base,namespace='CRA:HTML:2026:PART-XVIII:LABELLED-VALUE:FilerCategory',code='F607',title='Sponsoring Entity',valueContext='Sponsor',description='Field; labelled-value; – Required')]
        presentation_rows(rows)
        self.assertFalse(rows[0]['presentation']['visible'])
        self.assertEqual(rows[1]['presentation']['fieldTitle'],'Filer category')
        self.assertEqual(rows[1]['presentation']['title'],'Sponsoring Entity (Sponsor)')
        self.assertEqual(rows[1]['title'],'Sponsoring Entity')


class Schedule50Tests(unittest.TestCase):
    def setUp(self):
        import cra_html_sources as c
        self.c = c
        def entries(codes):
            return [s for n in codes for s in (str(n), 'for partner '+str(n))]
        headings = [
            'T4068(E) Rev. 25', 'Line 105 – Type of partner',
            'To identify the type of partner, enter one of the following codes:',
            'Residents of Canada', 'Codes:', *entries([1,2,3,4,10]),
            'Non-residents of Canada', 'Codes:', *entries(range(5,10)),
            'If you are entering code "4" on line 106 for a nominee, agent or broker, leave line 105 blank.',
            'Line 106 – Partner code',
            'To identify the status of the partner within the partnership, enter one of the following codes:',
            *entries(range(7)), 'Partner code for retired partner',
            'Box 002 – Partner code', '0', 'for slip only',
        ]
        self.raw = ('<main>' + ''.join('<p>'+v+'</p>' for v in headings) + '</main>').encode()
        self.guide = c.schedule50_guide(self.raw)
        self.page = ''.join(
            f'<p>&lt;{field}&gt;&lt;/{field}&gt;</p><p>{name}</p>'
            f'<p>- 2 numeric characters</p><p>-Refer to the T4068 Guide for details on the {name.lower()}</p>'
            for field, (_, name) in c.S50_FIELDS.items())

    def parse(self, form='T5013-FIN', edition='2026', page=None):
        from unittest.mock import patch
        raw = ('<main>' + (self.page if page is None else page) + '</main>').encode()
        item = {'source':'https://www.canada.ca/test.html','table':edition,'code':form}
        with patch.object(self.c.m, 'download', return_value=raw):
            rows, stats = self.c.parse_page(item, {}, self.guide)
        return self.c.presentation_rows(rows), stats

    def test_guide_provenance_identity_and_scoped_labels(self):
        c = self.c
        for year in ('2026','2027'):
            rows, stats = self.parse(edition=year)
            self.assertEqual((stats['explicitRows'], stats['unresolvedCodeFields']), (17,0))
            values = [r for r in rows if r['presentation']['visible']]
            self.assertEqual(len(values),17)
            self.assertEqual([r['code'] for r in values], list(map(str,range(1,11)))+list('0123456'))
            self.assertEqual([r['code'] for r in values if r['valueContext']=='Residents of Canada'],['1','2','3','4','10'])
            self.assertEqual([r['code'] for r in values if r['valueContext']=='Non-residents of Canada'],list('56789'))
            for r in values:
                self.assertEqual(r['source'], c.m.URLS['T5013'])
                self.assertEqual(r['presentation']['groupContext'], 'Schedule 50 · Line '+r['guideLine'])
                self.assertEqual(r['namespace'], 'CRA:HTML:'+year+':T5013-FIN:LABELLED-VALUE:'+r['field'])
                self.assertEqual(r['title'], 'partner '+r['code'])
                self.assertFalse(r['xsdCandidates'])
            self.assertEqual(self.guide['sha256'],c.m.sha(self.raw))

    def test_nominee_requires_blank_type_and_zero_is_valid(self):
        rows,_ = self.parse()
        by = {(r['guideLine'],r['code']):r for r in rows}
        self.assertEqual(by['105',self.c.S50_TYPE]['leaveBlankWhen']['equals'],'4')
        self.assertEqual(by['106','4']['requiresBlankLine'],'105')
        self.assertNotIn('requiresBlankLine',by['105','4'])
        self.assertIn(('106','0'),by)
        self.assertNotIn(('105','0'),by)
        self.assertNotIn(('106','00'),by)

    def test_no_spillover_to_slips_or_unrelated_fields(self):
        rows, stats = self.parse('T5013')
        self.assertEqual(stats['unresolvedCodeFields'],2)
        self.assertTrue(all('guideLine' not in r for r in rows))

    def test_guide_rejects_incomplete_shifted_or_ambiguous_evidence(self):
        for old,new in [(b'for partner 10',b''),(b'>10<',b'>4<'),(b'>5<',b'>05<'),
                        (b'leave line 105 blank',b'use line 105'),(b'Non-residents',b'Residents'),
                        (b'Line 106',b'Box 002'),(b'for partner 1',b'unknown 1')]:
            with self.subTest(old=old),self.assertRaises(ValueError):
                self.c.schedule50_guide(self.raw.replace(old,new,1))

    def test_financial_specification_drift_fails_closed(self):
        for page in (self.page*2,self.page.replace('T4068','T4000'),
                     self.page.replace('2 numeric','1 numeric'),self.page.replace(self.c.S50_TYPE,'OtherType')):
            with self.assertRaises(ValueError):
                self.parse(page=page)


class ProgressiveTests(unittest.TestCase):
    def setUp(self):
        import cra_code_sources as c
        self.c = c

    def tables(self, years=(2026, 2027)):
        tables = []
        for y in years:
            rows = [['', '1st', '2nd'],
                    ['Federal', 'A', '0', '10,000'], ['R', '0.1400', '0.2050'], ['K', '0', '650']]
            for reg in sorted(self.c.T4127_REGIONS):
                rows.extend([[reg, 'A', '0', '7,500'], ['V', '0.0505', '0.0915'], ['KP', '0', '308']])
            tables.append((f'Table 8.1 Rates (R, V), income thresholds (A), and constants (K, KP) for {y}', rows))
        return tables

    def test_combined_bands_are_exact_before_credits(self):
        rows = self.c.progressive_rows(self.tables())
        self.assertEqual(len(rows), 24)
        self.assertNotIn('QC', {r['code'] for r in rows})
        self.assertEqual(rows[0]['bands'], [[0,7500,1400,505,0,0],
                                            [7500,10000,1400,915,1050000000,378750000],
                                            [10000,None,2050,915,1400000000,607500000]])
        self.assertEqual(self.c._combine_t4127({0:1400,1:2010},{0:500,1:600})[-1],
                         [1,None,2010,600,140000,50000])

    def test_rejects_drift_and_undercoverage(self):
        for years in [(), (2026,), (2026, 2026), (2026, 2028)]:
            with self.subTest(years=years), self.assertRaises(ValueError):
                self.c.progressive_rows(self.tables(years))
        for i, j, invalid in [(1,2,'1'), (1,3,'0'), (2,2,'0.205'), (2,2,'0.6001'),
                              (3,2,'649'), (4,0,'QC'), (7,0,'AB'), (5,0,'R'), (6,1,''),
                              (1,3,'10,00'), (6,0,'K'), (6,2,'307.5')]:
            table = self.tables()
            table[0][1][i][j] = invalid
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                self.c.progressive_rows(table)

    def test_rolling_editions_archive_without_losing_ids(self):
        from unittest.mock import patch
        import tempfile, pathlib
        c = self.c
        with tempfile.TemporaryDirectory() as folder, patch.object(c.m,'DATA',pathlib.Path(folder)), \
             patch.object(c.m,'download',return_value=b'fixture'), patch.object(c.m,'tables') as tables:
            tables.return_value = self.tables()
            self.assertEqual(c.progressive('CRA-PROGRESSIVE')['count'],24)
            tables.return_value = self.tables((2027,2028))
            self.assertEqual(c.progressive('CRA-PROGRESSIVE')['count'],36)
            x = c.json.loads((c.m.DATA/'cra-progressive.json').read_text())
            self.assertEqual({r['year'] for r in x['rows'] if r.get('archived')}, {2026})
            self.assertEqual(x['activeYears'], [2027,2028])
            for years in [(2025, 2026), (2029, 2030)]:
                tables.return_value = self.tables(years)
                with self.assertRaises(ValueError):
                    c.progressive('CRA-PROGRESSIVE')


if __name__ == "__main__":
    unittest.main()
