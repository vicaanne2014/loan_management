# -*- coding: utf-8 -*-
"""
Generator supabase/seed.sql untuk LMS PamaFix Funding.

Sumber:
  * perhitungan_loan.xlsx (TIDAK ikut repo) — rate Term SOFR & LIBOR historis +
    kertas kerja fasilitas 234004 (PT Kalimantan Prima Persada).
  * Data demo lain (TTA, SJR, EPN, SPR, bank loan, leasing) dihitung dengan
    mesin kalkulasi yang sama agar angkanya konsisten.

Pemakaian:
  python scripts/generate-seed.py "<path>/perhitungan_loan.xlsx"

Model basis bunga (terbukti 31/31 baris kertas kerja KPP, selisih 0,00):
  * Baris periode (drawdown / bunga / rollover / pelunasan akhir periode):
        basis = outstanding tranche di awal periode − Σ pelunasan TENGAH periode
  * Pelunasan tengah periode:  basis = pokok yang dilunasi
  * Bunga = basis × (benchmark + margin) × days ÷ 360 ; WHT = −15% bunga
  * Total = pokok + bunga + WHT (penjumlahan; WHT negatif)
"""
import sys, uuid, json, datetime as dt
from decimal import Decimal as D, ROUND_HALF_UP
import openpyxl

XLSX = sys.argv[1] if len(sys.argv) > 1 else r"..\perhitungan_loan.xlsx"
OUT = "supabase/seed.sql"
TODAY = dt.date(2026, 9, 24)
NS = uuid.UUID("6f1c2d3e-4a5b-4c6d-8e7f-9a0b1c2d3e4f")
WHT = D("0.15")
PASSWORD = "Pama@2026!"

def uid(*parts):
    return str(uuid.uuid5(NS, "|".join(str(p) for p in parts)))

def r4(x):
    return D(x).quantize(D("0.0001"), rounding=ROUND_HALF_UP)

def q(v):
    """literal SQL"""
    if v is None:
        return "null"
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, (int,)):
        return str(v)
    if isinstance(v, D):
        return f"'{v}'"
    if isinstance(v, float):
        return f"'{D(str(v))}'"
    if isinstance(v, (dt.date, dt.datetime)):
        return f"'{v.isoformat()}'"
    if isinstance(v, list):
        return "array[" + ",".join(q(x) for x in v) + "]::text[]" if v else "'{}'::text[]"
    return "'" + str(v).replace("'", "''") + "'"

def insert(table, rows):
    if not rows:
        return ""
    cols = list(rows[0].keys())
    out = [f"insert into {table} ({', '.join(cols)}) values"]
    vals = []
    for r in rows:
        vals.append("  (" + ", ".join(q(r[c]) for c in cols) + ")")
    out.append(",\n".join(vals) + ";\n")
    return "\n".join(out)

def add_business_days(d, n):
    step = 1 if n > 0 else -1
    left = abs(n)
    while left:
        d += dt.timedelta(days=step)
        if d.weekday() < 5:
            left -= 1
    return d

def add_months(d, m):
    y = d.year + (d.month - 1 + m) // 12
    mo = (d.month - 1 + m) % 12 + 1
    import calendar
    day = min(d.day, calendar.monthrange(y, mo)[1])
    return dt.date(y, mo, day)

# ---------------------------------------------------------------- rate data
wb = openpyxl.load_workbook(XLSX, data_only=True)

def read_rates(sheet):
    ws = wb[sheet]
    out = {}
    for r in range(5, ws.max_row + 1):
        d = ws.cell(r, 2).value
        if not isinstance(d, dt.datetime):
            continue
        vals = []
        for c in (3, 4, 5, 6):
            v = ws.cell(r, c).value
            vals.append(None if v in (None, "") else r4(D(str(v)) / 100).quantize(D("0.00000001")))
        out[d.date()] = vals
    return out

RATES = {"TERM_SOFR": read_rates("Term SOFR"), "LIBOR": read_rates("LIBOR")}

# INDONIA — DATA DUMMY (tidak ada sumber di dokumen). Ganti dengan kutipan resmi BI.
indonia = {}
d0 = dt.date(2025, 1, 2)
base = D("0.0615")
while d0 <= TODAY:
    if d0.weekday() < 5:
        months = (d0.year - 2025) * 12 + d0.month
        v = (base - D("0.0006") * months).quantize(D("0.00000001"))
        indonia[d0] = [v, v, v, v]
    d0 += dt.timedelta(days=1)
RATES["INDONIA"] = indonia

TENOR_IDX = {"1M": 0, "3M": 1, "6M": 2, "1Y": 3}

def tenor_for(days):
    if days <= 31: return "1M"
    if days <= 92: return "3M"
    if days <= 183: return "6M"
    return "1Y"

def resolve_rate(bench, date, days):
    tenor = tenor_for(days)
    table = RATES[bench]
    d = date
    for _ in range(40):
        if d in table and table[d][TENOR_IDX[tenor]] is not None:
            return d, tenor, table[d][TENOR_IDX[tenor]]
        d -= dt.timedelta(days=1)
    raise ValueError(f"rate {bench} {date} tidak ditemukan")

def calc(base_amt, bench_rate, margin, days, principal):
    eff = D(bench_rate) + D(margin)
    interest = r4(D(base_amt) * eff * D(days) / D(360))
    wht = r4(-interest * WHT)
    total = r4(D(principal) + interest + wht)
    return eff, interest, wht, total

sql = []
sql.append("-- =============================================================================")
sql.append("-- SEED LMS PamaFix Funding — dihasilkan scripts/generate-seed.py. JANGAN diedit manual.")
sql.append(f"-- Tanggal acuan data: {TODAY.isoformat()}")
sql.append(f"-- Password seluruh akun demo: {PASSWORD}")
sql.append("-- =============================================================================")
sql.append("begin;")
AUDITED = ['related_party','reference_rate','system_configuration','bank','lessor','loan_facility',
           'facility_approval','facility_amendment','attachment','external_facility','loan_transaction',
           'invoice_interest_queue','reminder_rule','bank_loan','bank_repayment_schedule',
           'leasing_contract','leasing_installment','bank_noncash_facility','bank_cash_facility']
for t in AUDITED:
    sql.append(f"alter table {t} disable trigger trg_audit_{t};")

# ---------------------------------------------------------------- users (sync PamaFix)
USERS = [
    # key, pamafix id, nik, name, email, position, group, roles
    ("rina",   "PFX-00121", "10021345", "Rina Kartikasari",   "rina.admin@pama-demo.id",    "Treasury Officer",        "Treasury HO", ["TREASURY_ADMIN"]),
    ("budi",   "PFX-00134", "10021877", "Budi Santoso",       "budi.admin@pama-demo.id",    "Treasury Officer",        "Treasury HO", ["TREASURY_ADMIN"]),
    ("hendra", "PFX-00088", "10019002", "Hendra Wijaya",      "hendra.manager@pama-demo.id","Treasury Manager",        "Treasury HO", ["TREASURY_MANAGER"]),
    ("dewi",   "PFX-00090", "10019120", "Dewi Lestari",       "dewi.lead@pama-demo.id",     "Treasury Section Head",   "Treasury HO", ["TREASURY_ADMIN", "TREASURY_MANAGER"]),
    ("sari",   "PFX-00205", "10023310", "Sari Puspitasari",   "sari.invoice@pama-demo.id",  "AR & Invoicing Officer",  "Finance OTC", ["PIC_INVOICE"]),
    ("andi",   "PFX-00311", "10030118", "Andi Pratama",       "andi.auditor@pama-demo.id",  "Internal Auditor",        "Internal Audit", ["AUDITOR"]),
    ("admin",  "PFX-00001", "10000001", "Admin Sistem LMS",   "admin.lms@pama-demo.id",     "Application Administrator","IT Finance", ["SYSTEM_ADMIN", "AUDITOR"]),
]
U = {k: uid("user", k) for k, *_ in USERS}
ext_users, app_users, roles = [], [], []
sql.append("\n-- Akun login (Supabase Auth) — mensimulasikan akun PamaFix")
for k, pid, nik, name, email, pos, grp, rl in USERS:
    sql.append(f"""insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at, confirmation_token, email_change,
  email_change_token_new, recovery_token)
values ('00000000-0000-0000-0000-000000000000', '{U[k]}', 'authenticated', 'authenticated', '{email}',
  extensions.crypt('{PASSWORD}', extensions.gen_salt('bf')), now(),
  '{{"provider":"email","providers":["email"]}}', '{{"full_name":"{name}"}}', now(), now(), '', '', '', '')
on conflict (id) do nothing;
insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
values ('{uid("identity", k)}', '{U[k]}', '{U[k]}', '{{"sub":"{U[k]}","email":"{email}","email_verified":true}}', 'email', now(), now(), now())
on conflict do nothing;""")
    ext_users.append(dict(pamafix_user_id=pid, nik=nik, full_name=name, email=email, position=pos,
                          group_name=grp, funding_roles=rl, is_active=True))
    app_users.append(dict(id=U[k], pamafix_user_id=pid, nik=nik, full_name=name, email=email,
                          position=pos, group_name=grp, is_active=True,
                          last_synced_at=dt.datetime(2026, 9, 24, 5, 10)))
    for r in rl:
        roles.append(dict(user_id=U[k], role=r))
# user baru di PamaFix yang belum tersinkron — dipakai demo tombol "Sync"
ext_users.append(dict(pamafix_user_id="PFX-00342", nik="10031204", full_name="Yoga Firmansyah",
                      email="yoga.admin@pama-demo.id", position="Treasury Staff", group_name="Treasury HO",
                      funding_roles=["TREASURY_ADMIN"], is_active=True))
sql.append(insert("ext_pamafix_user", ext_users))
sql.append(insert("app_user", app_users))
sql.append(insert("app_user_role", roles))

# ---------------------------------------------------------------- konfigurasi
CFG = [
 ("WHT_RATE_INTEREST","0.15","Decimal","Perhitungan","Tarif WHT atas bunga (15%)"),
 ("DEFAULT_DAY_COUNT_BASIS","ACT/360","String","Perhitungan","Basis hari bunga intercompany"),
 ("DEFAULT_INTEREST_PERIOD","3","Int","Perhitungan","Periode bunga default (bulan)"),
 ("DAYS_INCLUSIVE_MODE","EndExclusive","String","Perhitungan","Days = Due − Disbursement, tanpa +1"),
 ("INTEREST_BASE_MODE","TrancheBased","String","Perhitungan","Basis bunga dihitung per tranche"),
 ("RATE_TENOR_THRESHOLD_DAYS","31","Int","Perhitungan","Days ≤ 31 → tenor 1M; > 31 → 3M"),
 ("RATE_LOOKBACK_BUSINESS_DAYS","2","Int","Perhitungan","Rate Based Date = 2 hari kerja sebelum pencairan"),
 ("DEFAULT_BENCHMARK_TYPE","TERM_SOFR","String","Perhitungan","Benchmark default fasilitas USD baru"),
 ("NOTICE_DATE_DEFAULT_LEAD_DAYS","7","Int","Perhitungan","Saran Notice Date = Due − 7 hari"),
 ("REMINDER_R1_LEAD_MIN_DAYS","7","Int","Pengingat","Pengingat outstanding — minimum hari"),
 ("REMINDER_R1_LEAD_MAX_DAYS","14","Int","Pengingat","Pengingat outstanding — maksimum hari"),
 ("REMINDER_R2_LEAD_MIN_DAYS","90","Int","Pengingat","Pengingat fasilitas berakhir — minimum hari"),
 ("REMINDER_R2_LEAD_MAX_DAYS","180","Int","Pengingat","Pengingat fasilitas berakhir — maksimum hari"),
 ("REMINDER_R3_LEAD_DAYS","7","Int","Pengingat","Pengingat bunga jatuh tempo"),
 ("MAX_ATTACHMENT_SIZE_MB","20","Int","Lampiran","Ukuran maksimum lampiran"),
 ("OWNERSHIP_SUBSIDIARY_MIN","50","Decimal","Master","Ambang kepemilikan Subsidiary (%)"),
 ("OWNERSHIP_ASSOCIATE_MIN","20","Decimal","Master","Ambang kepemilikan Associate (%)"),
 ("AD_PAMA_POPUP_TEXT","Sesuai Anggaran Dasar PAMA, pemberian pinjaman dengan jangka waktu dan jumlah tertentu memerlukan persetujuan Dewan Komisaris (BoC Approval). Pastikan dokumen persetujuan BoC sudah ditandatangani sebelum melanjutkan.","String","Teks","Teks dialog kebijakan BoC Approval"),
]
sql.append(insert("system_configuration", [dict(config_key=k, config_value=v, data_type=t, category=c,
    description=d, effective_from=dt.date(2020,1,1), reason="Nilai awal (seed)") for k,v,t,c,d in CFG]))

# ---------------------------------------------------------------- reminder & job
RULES = [
 ("R1","Outstanding jatuh tempo","Pengingat setiap outstanding intercompany loan yang akan jatuh tempo",7,14,True,True,"TERKONFIRMASI"),
 ("R2","Fasilitas berakhir","Pengingat setiap fasilitas intercompany yang akan berakhir",90,180,True,True,"TERKONFIRMASI"),
 ("R3","Bunga jatuh tempo","Pengingat bunga jatuh tempo + membuat draft tagihan bunga",7,None,True,True,"TERKONFIRMASI"),
 ("R4","Angsuran bank loan","Angsuran bank loan jatuh tempo",14,None,True,False,"ASUMSI"),
 ("R5","Cicilan leasing","Cicilan leasing jatuh tempo",7,None,True,False,"ASUMSI"),
 ("R6","Transaksi overdue","Transaksi melewati jatuh tempo dan belum dilunasi / di-rollover",0,None,True,True,"ASUMSI"),
 ("R7","Utilisasi tinggi","Utilisasi fasilitas ≥ 80%",0,None,True,False,"ASUMSI"),
 ("R8","Rate belum diinput","Rate benchmark periode berjalan belum tersedia",3,None,True,False,"ASUMSI"),
]
sql.append(insert("reminder_rule", [dict(code=c, name=n, description=d, lead_days_min=a, lead_days_max=b,
    notify_pama=p, notify_party=pt, is_active=True, source_status=s) for c,n,d,a,b,p,pt,s in RULES]))

JOBS = [
 ("SyncNoiDrawdownJob","*/15 * * * *","Ambil NOI status VERIFIED_WAITING_PAYMENT dari PamaFix PTP","Intercompany"),
 ("SyncSapSettlementJob","0 */2 * * *","Ambil clearing document pelunasan dari SAP FI/GL","Intercompany"),
 ("SyncPostedInvoiceJob","0 */2 * * *","Baca status invoice bunga (posted) dari PamaFix OTC","Monitoring"),
 ("DailyInterestAccrualJob","0 1 * * *","Akrual bunga berjalan","Intercompany"),
 ("InterestPeriodRolloverJob","0 3 * * *","Buat baris rollover untuk tranche yang periodenya berakhir tanpa pelunasan","Intercompany"),
 ("FacilityExpiryJob","0 4 * * *","Tandai fasilitas yang melewati tanggal akhir","Intercompany"),
 ("SyncSapRelatedPartyJob","0 5 * * *","Sinkronisasi master related party dari SAP","Master Data"),
 ("SyncSapExchangeRateJob","15 5 * * *","Sinkronisasi kurs harian dari SAP (TCURR)","Master Data"),
 ("SyncPamafixUserJob","10 5 * * *","Sinkronisasi user & role modul Funding dari PamaFix","Administrasi"),
 ("ReminderDispatchJob","0 6 * * *","Kirim pengingat R1–R8","Monitoring"),
 ("InvoiceInterestGeneratorJob","0 6 * * *","Buat draft tagihan bunga (R3)","Monitoring"),
 ("MaterializedPositionRefreshJob","*/30 * * * *","Segarkan cache posisi","Intercompany"),
 ("IntegrationLogCleanupJob","0 0 1 * *","Arsip log integrasi lama","Administrasi"),
]
sql.append(insert("job_definition", [dict(job_name=n, cron=c, description=d, module=m, is_active=True) for n,c,d,m in JOBS]))

# ---------------------------------------------------------------- master
PARTIES = [
 # key, sap, name, short, segment, type, own, year, pics, tax, addr, ccy, req_inv
 ("KPP","1000000021","PT Kalimantan Prima Persada","KPP","MINING_CONTRACTOR","SUBSIDIARY",D("99.9900"),2004,["finance@kpp-demo.id"],"01.234.567.8-091.000","Jl. Rawagelam I No. 9, Kawasan Industri Pulogadung, Jakarta","USD",False),
 ("TTA","1000000045","PT Tuah Turangga Agung","TTA","COAL_TRADER","SUBSIDIARY",D("95.0000"),2008,["treasury@tta-demo.id"],"02.345.678.9-091.000","Jl. Rawagelam I No. 9, Jakarta Timur","USD",True),
 ("SJR","1000000104","PT Sumbawa Jutaraya","SJR","MINING_CONTRACTOR","ASSOCIATE",D("30.0000"),2019,["finance@sjr-demo.id","treasury@sjr-demo.id"],"03.456.789.0-914.000","Sumbawa, Nusa Tenggara Barat","USD",False),
 ("EPN","1000000093","PT EPN (data demo)","EPN","COAL_TRADER","ASSOCIATE",D("40.0000"),2017,["finance@epn-demo.id"],"04.567.890.1-012.000","Jakarta Selatan","IDR",False),
 ("SPR","1000000078","PT SPR (data demo)","SPR",None,None,None,None,[],"05.678.901.2-013.000","Jakarta Pusat","USD",False),
 ("ABB","1000000131","PT ABB (data demo)","ABB","COAL_TRADER","SUBSIDIARY",D("60.0000"),2021,["finance@abb-demo.id"],"06.789.012.3-014.000","Balikpapan, Kalimantan Timur","USD",False),
]
P = {p[0]: uid("party", p[0]) for p in PARTIES}
rp_rows, sap_rows = [], []
for key, sap, name, short, seg, typ, own, year, pics, tax, addr, ccy, req in PARTIES:
    rp_rows.append(dict(id=P[key], sap_party_number=sap, party_name=name, tax_id=tax, address=addr,
        currency_code=ccy, short_name=short, segment=seg, party_type=typ, ownership_pct=own,
        acquisition_year=year, pic_emails=pics, requires_settlement_invoice=req, is_active=True,
        missing_in_sap=False, last_synced_at=dt.datetime(2026,9,24,5,0), created_by=U["rina"]))
    sap_rows.append(dict(sap_party_number=sap, party_name=name, tax_id=tax, address=addr, currency_code=ccy))
# ada di SAP, belum tersinkron → demo Sync SAP
sap_rows.append(dict(sap_party_number="1000000150", party_name="PT Mitra Prima Mineral (data demo)",
                     tax_id="07.890.123.4-015.000", address="Samarinda, Kalimantan Timur", currency_code="USD"))
sql.append(insert("ext_sap_business_partner", sap_rows))
sql.append(insert("related_party", rp_rows))

rate_rows = []
for bench, table in RATES.items():
    note = {"TERM_SOFR":"CME Term SOFR — perhitungan_loan.xlsx","LIBOR":"ICE LIBOR (historis) — perhitungan_loan.xlsx",
            "INDONIA":"DATA DUMMY — ganti dengan kutipan resmi Bank Indonesia"}[bench]
    for d, v in sorted(table.items()):
        rate_rows.append(dict(benchmark_type=bench, rate_based_date=d, tenor_1m=v[0], tenor_3m=v[1],
                              tenor_6m=v[2], tenor_1y=v[3], source_note=note))
for i in range(0, len(rate_rows), 500):
    sql.append(insert("reference_rate", rate_rows[i:i+500]))

BANKS = [("MANDIRI","PT Bank Mandiri (Persero) Tbk"),("BCA","PT Bank Central Asia Tbk"),
         ("MUFG","MUFG Bank, Ltd. Jakarta Branch"),("BNI","PT Bank Negara Indonesia (Persero) Tbk")]
B = {c: uid("bank", c) for c,_ in BANKS}
sql.append(insert("bank", [dict(id=B[c], code=c, name=n, is_active=True, created_by=U["rina"]) for c,n in BANKS]))
LESSORS = [("KAF","PT Komatsu Astra Finance"),("ASF","PT Astra Sedaya Finance"),
           ("SUN","PT Sun Finance (data demo)"),("ADIRA","PT Adira Dinamika Multi Finance Tbk")]
L = {c: uid("lessor", c) for c,_ in LESSORS}
sql.append(insert("lessor", [dict(id=L[c], code=c, name=n, is_active=True, created_by=U["rina"]) for c,n in LESSORS]))

# ---------------------------------------------------------------- fasilitas
FAC = {}
def facility(key, agreement, party, ftype, ccy, plafond, start, end, bench, margin, init_margin=None,
             init_bench=None, amend=0, status="ACTIVE", notes=None, creator="rina", initial_end=None,
             initial_plafond=None):
    FAC[key] = dict(id=uid("fac", key), agreement_number=agreement, related_party_id=P[party],
        facility_type=ftype, currency_code=ccy, plafond_amount=D(plafond),
        initial_plafond_amount=D(initial_plafond or plafond), start_date=start, end_date=end,
        initial_end_date=initial_end or end, benchmark_type=bench, margin_rate=D(margin),
        initial_margin_rate=D(init_margin or margin), interest_period_months=3, day_count_basis="ACT/360",
        status=status, current_amendment_no=amend, notes=notes, created_by=U[creator])
    return FAC[key]

facility("KPP","234004","KPP","REVOLVING","USD",100_000_000, dt.date(2020,6,30), dt.date(2027,6,30),
         "TERM_SOFR","0.011","0.015", amend=2,
         notes="Data kertas kerja asli (perhitungan_loan.xlsx). Tanggal akhir fasilitas tidak tercantum di kertas kerja — diasumsikan 30 Jun 2027.")
facility("TTA","ICL-TTA-2023-001","TTA","REVOLVING","USD",50_000_000, dt.date(2023,3,1), dt.date(2028,2,29),
         "TERM_SOFR","0.015", notes="Data demo — dihitung dengan mesin kalkulasi LMS.")
facility("SJR","ICL-SJR-2024-001","SJR","REVOLVING","USD",25_000_000, dt.date(2024,1,15), dt.date(2026,12,31),
         "TERM_SOFR","0.0175", notes="Data demo — fasilitas berakhir < 180 hari (memicu pengingat R2).")
facility("EPN","ICL-EPN-2025-001","EPN","TERM_LOAN","IDR",250_000_000_000, dt.date(2025,4,1), dt.date(2028,3,31),
         "INDONIA","0.02", creator="budi", notes="Data demo — benchmark INDONIA memakai rate DUMMY.")
facility("SPR","ICL-SPR-2026-001","SPR","REVOLVING","USD",15_000_000, dt.date(2026,10,1), dt.date(2029,9,30),
         "TERM_SOFR","0.015", status="DRAFT", creator="budi",
         notes="Draft — gate Borrowing Approval sudah, BoC Approval belum (demo wizard).")
sql.append(insert("loan_facility", list(FAC.values())))

amends = [
 dict(id=uid("amd","KPP",1), facility_id=FAC["KPP"]["id"], amendment_no=1, amendment_type="BENCHMARK",
      amendment_date=dt.date(2023,6,15), effective_from=dt.date(2023,6,15), old_benchmark_type="LIBOR",
      new_benchmark_type="TERM_SOFR", narrative="Transisi benchmark LIBOR ke Term SOFR (penghentian LIBOR USD). Margin tetap 1,50%.",
      created_by=U["rina"]),
 dict(id=uid("amd","KPP",2), facility_id=FAC["KPP"]["id"], amendment_no=2, amendment_type="MARGIN_RATE",
      amendment_date=dt.date(2024,7,16), effective_from=dt.date(2024,7,16), old_margin_rate=D("0.015"),
      new_margin_rate=D("0.011"), narrative="Penurunan margin 1,50% → 1,10% sesuai Amendment II Facility Agreement.",
      created_by=U["rina"]),
]
for a in amends:
    for k in ("old_plafond_amount","new_plafond_amount","old_end_date","new_end_date","old_margin_rate",
              "new_margin_rate","old_benchmark_type","new_benchmark_type"):
        a.setdefault(k, None)
sql.append(insert("facility_amendment", amends))

gates, atts, logs = [], [], []
def gate(fac, typ, done, who="rina", when=None, note=None):
    gates.append(dict(id=uid("gate", fac, typ), facility_id=FAC[fac]["id"], gate_type=typ, is_fulfilled=done,
        policy_ack=(typ == "BOC" and done), notes=note, fulfilled_by=U[who] if done else None,
        fulfilled_at=when if done else None))
    if done:
        logs.append(dict(entity_type="FACILITY", entity_id=FAC[fac]["id"], action="GATE_" + typ,
            from_status=None, to_status="FULFILLED", actor_id=U[who],
            actor_name=[u[3] for u in USERS if u[0]==who][0], actor_role="TREASURY_ADMIN",
            notes=note or ("Borrowing Approval terlampir" if typ=="BORROWING" else "BoC Approval terlampir; dialog AD PAMA diakui"),
            created_at=when))
def att(entity_type, entity_id, cat, name, size, who="rina", when=None, locked=True):
    atts.append(dict(id=uid("att", entity_id, name), entity_type=entity_type, entity_id=entity_id, category=cat,
        file_name=name, file_size=size, mime_type="application/pdf", storage_path=None, is_locked=locked,
        uploaded_by=U[who], uploaded_at=when or dt.datetime(2026,1,1)))

for key, created in [("KPP", dt.datetime(2020,6,25,9)), ("TTA", dt.datetime(2023,2,20,10)),
                     ("SJR", dt.datetime(2024,1,10,14)), ("EPN", dt.datetime(2025,3,25,11))]:
    who = "budi" if key == "EPN" else "rina"
    gate(key, "BORROWING", True, who, created)
    gate(key, "BOC", True, who, created + dt.timedelta(minutes=12))
    fid = FAC[key]["id"]; ag = FAC[key]["agreement_number"]
    att("FACILITY_APPROVAL", fid, "BORROWING_APPROVAL", f"Borrowing Approval - {ag}.pdf", 412_882, who, created)
    att("FACILITY_APPROVAL", fid, "BOC_APPROVAL", f"BoC Approval - {ag}.pdf", 1_204_551, who, created)
    att("FACILITY", fid, "AGREEMENT", f"Facility Agreement - {ag}.pdf", 2_331_004, who, created)
    logs.append(dict(entity_type="FACILITY", entity_id=fid, action="ACTIVATE", from_status="DRAFT",
        to_status="ACTIVE", actor_id=U[who], actor_name=[u[3] for u in USERS if u[0]==who][0],
        actor_role="TREASURY_ADMIN", notes="Fasilitas diaktifkan setelah kedua gate terpenuhi",
        created_at=created + dt.timedelta(minutes=20)))
att("AMENDMENT", uid("amd","KPP",1), "AMENDMENT", "Amendment I - Facility Agreement 234004.pdf", 1_804_220, when=dt.datetime(2023,6,20))
att("AMENDMENT", uid("amd","KPP",2), "AMENDMENT", "Amendment II - Facility Agreement 234004.pdf", 1_655_910, when=dt.datetime(2024,7,20))
gate("SPR", "BORROWING", True, "budi", dt.datetime(2026,9,22,15), "Borrowing Approval SPR ditandatangani 22 Sep 2026")
gate("SPR", "BOC", False)
att("FACILITY_APPROVAL", FAC["SPR"]["id"], "BORROWING_APPROVAL", "Borrowing Approval - ICL-SPR-2026-001.pdf",
    398_100, "budi", dt.datetime(2026,9,22,15), locked=False)
sql.append(insert("facility_approval", gates))

# ---------------------------------------------------------------- transaksi KPP (data asli)
TX, TR, AL = [], [], []
line = {}
def next_line(fac):
    line[fac] = line.get(fac, 0) + 1
    return line[fac]

def tranche(fac, no, amount, disb, bench, margin, amend_no, dd_txn):
    tid = uid("tr", fac, no)
    TR.append(dict(id=tid, facility_id=FAC[fac]["id"], tranche_no=no, drawdown_amount=D(amount),
        disbursement_date=disb, benchmark_type=bench, margin_rate=D(margin), amendment_no=amend_no,
        drawdown_transaction_id=dd_txn))
    return tid

ws = wb["Loan to affco - RLF"]
def xl(r):
    g = lambda c: ws.cell(r, c).value
    todate = lambda v: v.date() if isinstance(v, dt.datetime) else None
    return dict(notice=todate(g(2)), disb=todate(g(3)), due=todate(g(4)), drawdown=D(str(g(5) or 0)),
        principal=D(str(g(6) or 0)), interest=D(str(g(7) or 0)), wht=D(str(g(8) or 0)), total=D(str(g(9) or 0)),
        bench_rate=D(str(g(10))), eff=D(str(g(11))), days=int(g(12)), rbd=todate(g(13)), reff=g(14), colA=g(1))

# (baris excel, tranche, jenis, baris periode?, alokasi {tranche: jumlah}, pelunasan penutup?)
# Pelunasan penutup: basis = sisa tranche sebelum baris ini (rumus Excel E29-F34-F36-F37, E40-F42-F41)
KPP_ROWS = [
 (11,1,"DRAWDOWN",True,None,False),(12,1,"SETTLEMENT",False,None,False),(13,1,"SETTLEMENT",False,None,False),
 (14,1,"SETTLEMENT",False,None,False),(15,1,"SETTLEMENT",False,None,False),(16,1,"SETTLEMENT",False,None,False),
 (17,1,"SETTLEMENT",False,None,False),(18,1,"SETTLEMENT",False,None,False),(19,1,"INTEREST",True,None,False),
 (20,1,"SETTLEMENT",False,None,False),(21,1,"SETTLEMENT",False,None,False),(22,1,"SETTLEMENT",False,None,False),
 (23,1,"INTEREST",True,None,False),(24,1,"INTEREST",True,None,False),(25,1,"SETTLEMENT",False,None,False),
 (28,2,"DRAWDOWN",True,None,False),(29,3,"DRAWDOWN",True,None,False),(30,2,"SETTLEMENT",False,None,False),
 (31,2,"SETTLEMENT",True,None,False),(32,3,"INTEREST",True,None,False),(33,3,"INTEREST",True,None,False),
 (34,3,"SETTLEMENT",False,None,False),
 (35,3,"SETTLEMENT",False,{3:D(1_000_000),2:D(1_000_000)},True),
 (36,3,"SETTLEMENT",False,None,False),(37,3,"SETTLEMENT",False,None,False),
 (40,4,"DRAWDOWN",True,None,False),(41,4,"SETTLEMENT",True,None,False),(42,4,"SETTLEMENT",False,None,False),
 (43,4,"SETTLEMENT",False,None,True),
 (44,5,"DRAWDOWN",True,None,False),(45,6,"DRAWDOWN",True,None,False),
]
TRANCHE_META = {1:("LIBOR","0.015",0),2:("TERM_SOFR","0.015",1),3:("TERM_SOFR","0.015",1),
                4:("TERM_SOFR","0.011",2),5:("TERM_SOFR","0.011",2),6:("TERM_SOFR","0.011",2)}

rows = [(r, t, typ, per, alloc, xl(r)) for r, t, typ, per, alloc, _c in KPP_ROWS]
CLOSING = {r for r, *_x, c in KPP_ROWS if c}
# outstanding tranche di awal tiap periode dihitung dari urutan baris
def settled_before(tr, disb):
    """pokok tranche yang dilunasi pada periode SEBELUM periode yang dimulai `disb`"""
    s = D(0)
    for r, t, typ, per, alloc, x in rows:
        if x["disb"] < disb:
            if alloc:
                s += alloc.get(tr, D(0))
            elif t == tr:
                s += x["principal"]
    return s

tranche_amount = {t: x["drawdown"] for r, t, typ, per, alloc, x in rows if typ == "DRAWDOWN"}
# Anomali di kertas kerja Excel: basis bunga di-hardcode, tidak sesuai pokok baris itu.
# Angka yang SUDAH ditagihkan dipertahankan; baris ditandai untuk konfirmasi Treasury.
EXCEL_ANOMALY = {25: (D(3_000_000), "ANOMALI EXCEL: rumus G25 = (3000000)*K25*L25/360 — basis di-hardcode 3.000.000, "
                                    "padahal pokok dilunasi 1.000.000. Nilai tertagih dipertahankan; perlu konfirmasi Treasury.")}
golden = []
for r, t, typ, per, alloc, x in rows:
    bench, margin, amend_no = TRANCHE_META[t]
    if per:
        outstanding_start = tranche_amount[t] - settled_before(t, x["disb"])
        mids = [(rr, xx["principal"] if not al else al.get(t, D(0))) for rr, tt, ty, pp, al, xx in rows
                if not pp and xx["disb"] == x["disb"] and (tt == t or (al and t in al))]
        base_amt = outstanding_start - sum((m for _, m in mids), D(0))
        mode = "FULL_DRAWDOWN" if typ == "DRAWDOWN" and not mids else ("DRAWDOWN_NET" if typ == "DRAWDOWN" else "TRANCHE_REMAINING")
        formula = f"Outstanding awal periode {outstanding_start:,.0f}" + ("".join(f" − baris Excel {rr} ({m:,.0f})" for rr, m in mids))
    elif r in CLOSING:
        prior = [(rr, (al or {tt: xx["principal"]}).get(t, D(0))) for rr, tt, ty, pp, al, xx in rows
                 if rr != r and xx["due"] < x["due"] and (tt == t or (al and t in al)) and ty != "DRAWDOWN"]
        base_amt = tranche_amount[t] - sum((m for _, m in prior), D(0))
        mode = "TRANCHE_REMAINING"
        formula = f"Sisa tranche #{t}: {tranche_amount[t]:,.0f}" + "".join(f" − baris Excel {rr} ({m:,.0f})" for rr, m in prior if m)
    else:
        base_amt = x["principal"]
        mode = "SETTLEMENT_AMOUNT"; formula = f"Pokok dilunasi {base_amt:,.0f}"
    anomaly = None
    if r in EXCEL_ANOMALY:
        base_amt, anomaly = EXCEL_ANOMALY[r]
        mode = "MANUAL_OVERRIDE"; formula = f"Basis tetap {base_amt:,.0f} (hardcode Excel)"
    eff, interest, wht, total = calc(base_amt, x["bench_rate"], margin, x["days"], x["principal"])
    assert x["disb"] + dt.timedelta(days=x["days"]) == x["due"], f"days tidak konsisten baris {r}"
    diff = abs(interest - x["interest"])
    assert diff < D("0.01"), f"baris {r}: bunga {interest} vs excel {x['interest']}"
    golden.append((r, t, typ, str(base_amt), str(x["bench_rate"]), margin, x["days"], str(x["interest"]), str(interest),
                   "ANOMALI" if anomaly else ""))
    txn_id = uid("txn", "KPP", r)
    ln = next_line("KPP")
    ext = None
    if r == 43: ext = "SAP-CLR-1200000152"
    if r == 44: ext = "SAP-CLR-2000143627"
    if r == 45: ext = "NOI-2000171229"
    tranche_id = uid("tr", "KPP", t)
    TX.append(dict(id=txn_id, facility_id=FAC["KPP"]["id"], tranche_id=tranche_id, line_no=ln, txn_type=typ,
        is_period_row=per, notice_date=x["notice"], disbursement_date=x["disb"], days=x["days"], due_date=x["due"],
        drawdown_amount=x["drawdown"], settlement_principal=x["principal"], interest_base_amount=r4(base_amt),
        interest_base_mode=mode, interest_base_formula=formula, benchmark_type=bench, rate_tenor=tenor_for(x["days"]),
        rate_based_date=x["rbd"], benchmark_rate=x["bench_rate"], margin_rate=D(margin), effective_rate=eff,
        interest_amount=interest, wht_amount=wht, total_settlement=total, currency_code="USD",
        source_flag="MIGRATION", external_ref=ext, status="POSTED",
        remarks=anomaly or f"Migrasi kertas kerja Excel baris {r}", created_by=U["rina"],
        created_at=dt.datetime.combine(x["notice"] or x["disb"], dt.time(9, 0)),
        posted_by=U["hendra"], posted_at=dt.datetime.combine(x["disb"], dt.time(16, 0))))
    if typ == "DRAWDOWN":
        tranche("KPP", t, x["drawdown"], x["disb"], bench, margin, amend_no, txn_id)
    if x["principal"] > 0:
        for tt, amt in (alloc or {t: x["principal"]}).items():
            AL.append(dict(transaction_id=txn_id, tranche_id=uid("tr", "KPP", tt), principal_amount=amt))

# ---------------------------------------------------------------- transaksi demo (mesin sama)
def demo_txn(fac, tno, typ, disb, days, principal=D(0), drawdown=D(0), period=True, base_override=None,
             status="POSTED", creator="rina", poster="hendra", source="MANUAL", ext=None, notice=None,
             reason=None, remark=None):
    f = FAC[fac]
    tid = uid("tr", fac, tno)
    rbd, tenor, bench_rate = resolve_rate(f["benchmark_type"], add_business_days(disb, -2), days)
    base_amt = base_override if base_override is not None else (drawdown if typ == "DRAWDOWN" else principal)
    eff, interest, wht, total = calc(base_amt, bench_rate, f["margin_rate"], days, principal)
    txn_id = uid("txn", fac, typ, disb, tno, principal, drawdown)
    mode = ("FULL_DRAWDOWN" if typ == "DRAWDOWN" else "TRANCHE_REMAINING") if period else "SETTLEMENT_AMOUNT"
    posted = status == "POSTED"
    TX.append(dict(id=txn_id, facility_id=f["id"], tranche_id=tid if (typ != "DRAWDOWN" or posted) else None,
        line_no=next_line(fac), txn_type=typ, is_period_row=period, notice_date=notice or add_business_days(disb, -3),
        disbursement_date=disb, days=days, due_date=disb + dt.timedelta(days=days), drawdown_amount=drawdown,
        settlement_principal=principal, interest_base_amount=r4(base_amt), interest_base_mode=mode,
        interest_base_formula=(f"Outstanding awal periode {base_amt:,.0f}" if period else f"Pokok dilunasi {base_amt:,.0f}"),
        benchmark_type=f["benchmark_type"], rate_tenor=tenor, rate_based_date=rbd, benchmark_rate=bench_rate,
        margin_rate=f["margin_rate"], effective_rate=eff, interest_amount=interest, wht_amount=wht,
        total_settlement=total, currency_code=f["currency_code"], source_flag=source, external_ref=ext,
        manual_reason=reason, status=status, remarks=remark, created_by=U[creator],
        created_at=dt.datetime.combine(add_business_days(disb, -3), dt.time(10, 30)),
        verified_by=U[creator] if status in ("VERIFIED", "POSTED") else None,
        verified_at=dt.datetime.combine(add_business_days(disb, -2), dt.time(11, 0)) if status in ("VERIFIED","POSTED") else None,
        posted_by=U[poster] if posted else None,
        posted_at=dt.datetime.combine(disb, dt.time(15, 0)) if posted else None))
    if typ == "DRAWDOWN" and posted:
        tranche(fac, tno, drawdown, disb, f["benchmark_type"], f["margin_rate"], f["current_amendment_no"], txn_id)
    if principal > 0 and (typ != "DRAWDOWN"):
        AL.append(dict(transaction_id=txn_id, tranche_id=tid, principal_amount=principal))
    return txn_id

M = D(1_000_000)
# TTA — tranche 1: 12 jt, pelunasan tengah periode 4 jt; tranche 2: 10 jt
d1 = dt.date(2025,10,6)
demo_txn("TTA",1,"DRAWDOWN",d1,92,drawdown=12*M, source="AUTO_PAMAFIX", ext="NOI-TTA-25100601")
p2 = dt.date(2026,1,6)
demo_txn("TTA",1,"SETTLEMENT",p2,45,principal=4*M,period=False, source="AUTO_SAP", ext="SAP-CLR-1200004471")
demo_txn("TTA",1,"INTEREST",p2,(add_months(p2,3)-p2).days, base_override=8*M)
p3 = add_months(p2,3)
demo_txn("TTA",1,"INTEREST",p3,(add_months(p3,3)-p3).days, base_override=8*M)
p4 = add_months(p3,3)
demo_txn("TTA",1,"INTEREST",p4,(add_months(p4,3)-p4).days, base_override=8*M)   # jatuh tempo 6 Okt 2026
d2 = dt.date(2026,8,10)
demo_txn("TTA",2,"DRAWDOWN",d2,92,drawdown=10*M, source="AUTO_PAMAFIX", ext="NOI-TTA-26081001")

# SJR — tranche 1: 6 jt; pelunasan 1,5 jt dari SAP menunggu posting (VERIFIED)
d3 = dt.date(2026,7,20)
demo_txn("SJR",1,"DRAWDOWN",d3,92,drawdown=6*M, creator="budi", source="AUTO_PAMAFIX", ext="NOI-SJR-26072001")
demo_txn("SJR",1,"SETTLEMENT",d3,60,principal=D(1_500_000),period=False,status="VERIFIED",creator="budi",
         source="AUTO_SAP", ext="SAP-CLR-1200009913", remark="Pelunasan sebagian — menunggu posting Treasury Manager")
demo_txn("SJR",1,"SETTLEMENT",d3,64,principal=D(500_000),period=False,status="DRAFT",creator="rina",
         source="MANUAL", reason="Clearing SAP belum muncul; nilai dari email notice SJR tanggal 21 Sep 2026",
         remark="Input manual dari email notice")

# EPN — IDR term loan, 150 M
d4 = dt.date(2026,6,1)
demo_txn("EPN",1,"DRAWDOWN",d4,92,drawdown=D(150_000_000_000), creator="budi", poster="dewi", source="AUTO_PAMAFIX", ext="NOI-EPN-26060101")
d5 = d4 + dt.timedelta(days=92)
demo_txn("EPN",1,"INTEREST",d5,(add_months(d5,3)-d5).days, base_override=D(150_000_000_000), creator="budi", poster="dewi",
         source="SYSTEM", remark="Rollover bunga periode berikutnya (tidak ada pelunasan pokok)")

sql.append(insert("loan_tranche", TR))
sql.append(insert("loan_transaction", TX))
sql.append(insert("transaction_allocation", AL))

# log approval transaksi
for t in TX:
    who = [u for u in USERS if U[u[0]] == t["created_by"]][0]
    logs.append(dict(entity_type="TRANSACTION", entity_id=t["id"],
        action="MIGRATE" if t["source_flag"] == "MIGRATION" else "CREATE", from_status=None, to_status="DRAFT",
        actor_id=t["created_by"], actor_name=who[3], actor_role="TREASURY_ADMIN",
        notes=t["remarks"] if t["source_flag"] == "MIGRATION" else f"Sumber: {t['source_flag']}", created_at=t["created_at"]))
    if t.get("verified_by"):
        logs.append(dict(entity_type="TRANSACTION", entity_id=t["id"], action="VERIFY", from_status="DRAFT",
            to_status="VERIFIED", actor_id=t["verified_by"], actor_name=who[3], actor_role="TREASURY_ADMIN",
            notes=None, created_at=t["verified_at"]))
    if t.get("posted_by"):
        pw = [u for u in USERS if U[u[0]] == t["posted_by"]][0]
        logs.append(dict(entity_type="TRANSACTION", entity_id=t["id"], action="POST", from_status="VERIFIED",
            to_status="POSTED", actor_id=t["posted_by"], actor_name=pw[3], actor_role="TREASURY_MANAGER",
            notes=None, created_at=t["posted_at"]))
for t in TX:
    t.setdefault("verified_by", None); t.setdefault("verified_at", None)

# ---------------------------------------------------------------- tagihan bunga
queue = []
def q_item(fac, txn_filter, status, **kw):
    t = [x for x in TX if x["facility_id"] == FAC[fac]["id"] and txn_filter(x)][0]
    item = dict(id=uid("iq", t["id"]), facility_id=FAC[fac]["id"], transaction_id=t["id"],
        period_start=t["disbursement_date"], period_end=t["due_date"], gross_amount=t["interest_amount"],
        wht_amount=t["wht_amount"], net_amount=t["interest_amount"] + t["wht_amount"],
        currency_code=t["currency_code"], status=status, otc_invoice_number=None, reject_reason=None,
        failure_reason=None, approved_by=None, approved_at=None, submitted_at=None,
        created_at=dt.datetime.combine(t["due_date"] - dt.timedelta(days=7), dt.time(6, 0)))
    item.update(kw)
    queue.append(item)
    return item
# KPP tranche 6: bunga jatuh tempo 15 Sep 2026 — sudah disetujui & terkirim, menunggu posting OTC
q_item("KPP", lambda x: x["line_no"] == len([r for r in KPP_ROWS]), "SUBMITTED", approved_by=U["sari"],
       approved_at=dt.datetime(2026,9,9,9,20), submitted_at=dt.datetime(2026,9,9,9,25),
       otc_invoice_number="OTC-INT-2026-0917")
# TTA tranche 1: jatuh tempo 6 Okt 2026 — menunggu persetujuan PIC Invoice
q_item("TTA", lambda x: x["txn_type"] == "INTEREST" and x["due_date"] == add_months(p4,3), "PENDING_APPROVAL",
       created_at=dt.datetime(2026,9,24,6,0))
# EPN periode pertama — sudah POSTED di OTC
q_item("EPN", lambda x: x["txn_type"] == "DRAWDOWN", "POSTED", approved_by=U["sari"],
       approved_at=dt.datetime(2026,8,26,10,0), submitted_at=dt.datetime(2026,8,26,10,5),
       otc_invoice_number="OTC-INT-2026-0842")
sql.append(insert("invoice_interest_queue", queue))
for it in queue:
    if it["approved_by"]:
        logs.append(dict(entity_type="INVOICE", entity_id=it["id"], action="APPROVE", from_status="PENDING_APPROVAL",
            to_status="APPROVED", actor_id=U["sari"], actor_name="Sari Puspitasari", actor_role="PIC_INVOICE",
            notes="Nilai sesuai kertas kerja", created_at=it["approved_at"]))
        logs.append(dict(entity_type="INVOICE", entity_id=it["id"], action="SUBMIT_OTC", from_status="APPROVED",
            to_status="SUBMITTED", actor_id=U["sari"], actor_name="Sari Puspitasari", actor_role="PIC_INVOICE",
            notes=f"Terkirim ke PamaFix OTC — {it['otc_invoice_number']}", created_at=it["submitted_at"]))
    logs.insert(0, dict(entity_type="INVOICE", entity_id=it["id"], action="GENERATE", from_status=None,
        to_status="PENDING_APPROVAL", actor_id=None, actor_name="Sistem (InvoiceInterestGeneratorJob)",
        actor_role="SYSTEM", notes="Dibuat otomatis — bunga jatuh tempo dalam 7 hari (R3)", created_at=it["created_at"]))
ep = [q for q in queue if q["status"] == "POSTED"][0]
logs.append(dict(entity_type="INVOICE", entity_id=ep["id"], action="OTC_POSTED", from_status="SUBMITTED",
    to_status="POSTED", actor_id=None, actor_name="Sistem (SyncPostedInvoiceJob)", actor_role="SYSTEM",
    notes="Invoice berstatus posted di PamaFix OTC", created_at=dt.datetime(2026,8,26,14,0)))

# ---------------------------------------------------------------- simulasi sistem sumber
sql.append(insert("ext_pamafix_noi", [
 dict(noi_number="NOI-TTA-26092201", sap_party_number="1000000045", agreement_number="ICL-TTA-2023-001",
      amount=D(5_000_000), currency_code="USD", notice_date=dt.date(2026,9,22), disbursement_date=dt.date(2026,9,29),
      status="VERIFIED_WAITING_PAYMENT"),
 dict(noi_number="NOI-KPP-26092301", sap_party_number="1000000021", agreement_number="234004",
      amount=D(7_500_000), currency_code="USD", notice_date=dt.date(2026,9,23), disbursement_date=dt.date(2026,9,30),
      status="VERIFIED_WAITING_PAYMENT"),
 dict(noi_number="NOI-SJR-26091801", sap_party_number="1000000104", agreement_number="ICL-SJR-2024-001",
      amount=D(2_000_000), currency_code="USD", notice_date=dt.date(2026,9,18), disbursement_date=dt.date(2026,9,25),
      status="DRAFT"),
 dict(noi_number="NOI-TTA-26081001", sap_party_number="1000000045", agreement_number="ICL-TTA-2023-001",
      amount=D(10_000_000), currency_code="USD", notice_date=dt.date(2026,8,5), disbursement_date=dt.date(2026,8,10),
      status="PAID"),
]))
sql.append(insert("ext_sap_clearing", [
 dict(clearing_number="SAP-CLR-1200010244", sap_party_number="1000000045", agreement_number="ICL-TTA-2023-001",
      amount=D(2_000_000), currency_code="USD", document_date=dt.date(2026,9,23)),
 dict(clearing_number="SAP-CLR-1200009913", sap_party_number="1000000104", agreement_number="ICL-SJR-2024-001",
      amount=D(1_500_000), currency_code="USD", document_date=dt.date(2026,9,18)),
]))
sql.append(insert("ext_otc_invoice", [
 dict(invoice_number="OTC-INT-2026-0917", queue_id=[x for x in queue if x["otc_invoice_number"]=="OTC-INT-2026-0917"][0]["id"],
      sap_party_number="1000000021", amount=[x for x in queue if x["otc_invoice_number"]=="OTC-INT-2026-0917"][0]["net_amount"],
      currency_code="USD", status="POSTED", submitted_at=dt.datetime(2026,9,9,9,25), posted_at=dt.datetime(2026,9,10,8,0)),
 dict(invoice_number="OTC-INT-2026-0842", queue_id=ep["id"], sap_party_number="1000000093", amount=ep["net_amount"],
      currency_code="IDR", status="POSTED", submitted_at=dt.datetime(2026,8,26,10,5), posted_at=dt.datetime(2026,8,26,14,0)),
]))

# ---------------------------------------------------------------- intercompany di luar PAMA
sql.append(insert("external_facility", [
 dict(lender_name="PT Tuah Turangga Agung", borrower_name="PT ABB (data demo)", agreement_number="TTA-ABB-2024-01",
      currency_code="USD", plafond_amount=D(25_000_000), outstanding_amount=D(8_000_000), start_date=dt.date(2024,4,1),
      end_date=dt.date(2027,3,31), margin_rate=D("0.0175"), as_of_date=dt.date(2026,8,31), source="UPLOAD",
      created_by=U["rina"]),
 dict(lender_name="PT Kalimantan Prima Persada", borrower_name="PT ABB (data demo)", agreement_number="KPP-ABB-2025-02",
      currency_code="USD", plafond_amount=D(10_000_000), outstanding_amount=D(2_500_000), start_date=dt.date(2025,2,1),
      end_date=dt.date(2027,1,31), margin_rate=D("0.015"), as_of_date=dt.date(2026,8,31), source="UPLOAD",
      created_by=U["rina"]),
]))

# ---------------------------------------------------------------- bank loan
bank_loans, sched = [], []
def bank_loan(key, bank, agr, ccy, limit, itype, rate_desc, start, end, n, principal_each, rate):
    bid = uid("bl", key)
    bank_loans.append(dict(id=bid, bank_id=B[bank], agreement_number=agr, currency_code=ccy, limit_amount=D(limit),
        interest_type=itype, rate_description=rate_desc, start_date=start, end_date=end, boc_fulfilled=True,
        status="ACTIVE", notes="Data demo — requirement Bank Loan belum final (ASUMSI).", created_by=U["rina"]))
    outstanding = D(limit)
    for i in range(1, n + 1):
        due = add_months(start, 3 * i)
        days = (due - add_months(start, 3 * (i - 1))).days
        interest = r4(outstanding * D(rate) * D(days) / D(360))
        paid = due < TODAY
        sched.append(dict(id=uid("bls", key, i), bank_loan_id=bid, installment_no=i, due_date=due,
            principal=D(principal_each), interest=interest, paid_date=due if paid else None,
            paid_principal=D(principal_each) if paid else None, paid_interest=interest if paid else None,
            payment_ref=f"SAP-PAY-{key}-{i:03d}" if paid else None))
        outstanding -= D(principal_each)
bank_loan("MDR","MANDIRI","MDR/CRO/PK/2025/0114","USD",50_000_000,"FLOATING","Term SOFR 3M + 2,10%",
          dt.date(2025,1,15), dt.date(2028,1,15), 12, 50_000_000/12, "0.0645")
bank_loan("BCA","BCA","BCA/KPK/2025/331","IDR",1_000_000_000_000,"FIXED","Fixed 7,25% p.a.",
          dt.date(2025,7,1), dt.date(2030,7,1), 20, 50_000_000_000, "0.0725")
sql.append(insert("bank_loan", bank_loans))
sql.append(insert("bank_repayment_schedule", sched))


# ---------------------------------------------------------------- bank loan non-cash (OQ-27)
NC_NOTE = "Data demo — field & requirement belum final (ASUMSI), lihat OQ-27."
sql.append(insert("bank_noncash_facility", [
 dict(id="1a2b3c4d-5e6f-5a7b-8c9d-0e1f2a3b4c5d", bank_id=B["MANDIRI"], instrument_type="BANK_GARANSI", instrument_number="MDR/BG/2026/00871",
      beneficiary_name="PT Adaro Energy Indonesia Tbk (customer)", guarantee_amount=D(15_000_000_000), currency_code="IDR",
      issue_date=dt.date(2026,1,10), expiry_date=dt.date(2026,10,10), status="ACTIVE", notes=NC_NOTE, created_by=U["rina"]),
 dict(id="2b3c4d5e-6f7a-5b8c-9d0e-1f2a3b4c5d6e", bank_id=B["BCA"], instrument_type="LC", instrument_number="BCA/LC/2025/00214",
      beneficiary_name="Komatsu Ltd. (supplier alat berat)", guarantee_amount=D(4_200_000), currency_code="USD",
      issue_date=dt.date(2025,11,1), expiry_date=dt.date(2027,11,1), status="ACTIVE", notes=NC_NOTE, created_by=U["rina"]),
]))

# ---------------------------------------------------------------- bank loan cash (tahap 2B)
# Hanya fasilitas dan transaksi. Tutup bulan sengaja tidak diisi: itu aksi yang didemokan lewat aplikasi.
CASH_NOTE = "Data demo bank cash."
UNDRAWN_TIERS = [dict(minRatio="0.5", rate="0.0075"), dict(minRatio="0", rate="0.005")]
UTIL_TIERS = [dict(minRatio="0.5", rate="0.0025"), dict(minRatio="0", rate="0.005")]
INT_PERIOD1 = D("132455.5556")  # 8.000.000 x (4,30% + 2,25%) x 91 / 360
cash_fac = dict(id=uid("bcf", "BCA-REV"), bank_id=B["BCA"], agreement_number="BCA/RCF/2026/0007", currency_code="USD",
    facility_type="REVOLVING", plafond_amount=D(20_000_000), start_date=dt.date(2026,1,1), end_date=dt.date(2027,12,31),
    margin_1m=D("0.0200"), margin_3m=D("0.0225"), margin_6m=D("0.0250"), arrangement_fee=D(50_000), fee_basis=None,
    fee_tiers=json.dumps(dict(UNDRAWN=UNDRAWN_TIERS, UTILIZATION=UTIL_TIERS)), fee_payment_days=["03-31","06-30","09-30","12-31"],
    borrowing_approval_ok=True, boc_approval_ok=True, status="ACTIVE", notes=CASH_NOTE + " Dasar fee belum ditetapkan Treasury (kedua hasil ditampilkan).", created_by=U["rina"])
cash_draft = dict(id=uid("bcf", "MDR-TL"), bank_id=B["MANDIRI"], agreement_number="MDR/TL/2026/0031", currency_code="IDR",
    facility_type="TERM_LOAN", plafond_amount=D(300_000_000_000), start_date=dt.date(2026,11,1), end_date=dt.date(2029,10,31),
    margin_1m=None, margin_3m=D("0.0210"), margin_6m=None, arrangement_fee=D(0), fee_basis="UNDRAWN",
    fee_tiers=json.dumps(dict(UNDRAWN=UNDRAWN_TIERS)), fee_payment_days=["06-30","12-31"],
    borrowing_approval_ok=False, boc_approval_ok=False, status="DRAFT", notes=CASH_NOTE + " Menunggu persetujuan Borrowing dan BOC.", created_by=U["rina"])
sql.append(insert("bank_cash_facility", [cash_fac, cash_draft]))
dd1, dd2 = uid("bce", "BCA-REV", 1), uid("bce", "BCA-REV", 4)
def cash_event(seq, typ, date, **kw):
    row = dict(id=uid("bce", "BCA-REV", seq), facility_id=cash_fac["id"], seq=seq, event_type=typ, event_date=date,
               drawdown_id=None, amount=None, tenor=None, benchmark_rate=None, period_start=None, created_by=U["rina"])
    row.update(kw)
    sql.append(insert("bank_cash_event", [row]))
# Drawdown 1: 3 bulan, sudah roll over, bunga periode 1 dibayar. Drawdown 2: lunas. Drawdown 3: menunggu rate.
cash_event(1, "DRAWDOWN", dt.date(2026,4,1), amount=D(8_000_000), tenor="3M", benchmark_rate=D("0.0430"))
cash_event(2, "ROLLOVER", dt.date(2026,7,1), drawdown_id=dd1, benchmark_rate=D("0.0435"))
cash_event(3, "INTEREST_PAYMENT", dt.date(2026,7,2), drawdown_id=dd1, period_start=dt.date(2026,4,1), amount=INT_PERIOD1)
cash_event(4, "DRAWDOWN", dt.date(2026,8,10), amount=D(2_000_000), tenor="1M", benchmark_rate=D("0.0425"))
cash_event(5, "REPAYMENT", dt.date(2026,9,10), drawdown_id=dd2, amount=D(2_000_000))
cash_event(6, "DRAWDOWN", dt.date(2026,9,15), amount=D(1_500_000), tenor="1M")

# ---------------------------------------------------------------- leasing
contracts, inst = [], []
def leasing(key, lessor, number, desc, serial, fa, ccy, acq, dp, tenor, rate, start):
    cid = uid("ls", key)
    fin = D(acq) - D(dp)
    contracts.append(dict(id=cid, lessor_id=L[lessor], contract_number=number, asset_description=desc,
        asset_serial=serial, fixed_asset_number=fa, currency_code=ccy, acquisition_value=D(acq), down_payment=D(dp),
        financed_amount=fin, tenor_months=tenor, interest_rate=D(rate), start_date=start, status="ACTIVE",
        created_by=U["rina"]))
    mr = D(rate) / 12
    pay = (fin * mr / (1 - (1 + mr) ** (-tenor))).quantize(D("0.01"))
    bal = fin
    for i in range(1, tenor + 1):
        interest = (bal * mr).quantize(D("0.01"))
        principal = pay - interest if i < tenor else bal
        due = add_months(start, i)
        paid = due < TODAY
        inst.append(dict(id=uid("lsi", key, i), leasing_contract_id=cid, installment_no=i, due_date=due,
            principal=principal, interest=interest, paid_date=due if paid else None,
            paid_amount=(principal + interest) if paid else None, payment_ref=f"SAP-PAY-{key}-{i:03d}" if paid else None))
        bal -= principal
leasing("KAF1","KAF","KAF/PAMA/2025/0087","Komatsu HD785-7 Dump Truck (2 unit)","HD785-7-J21887, J21890","FA-500120887",
        "USD",3_200_000,640_000,36,"0.0690",dt.date(2025,3,1))
leasing("ASF1","ASF","ASF/FLT/2026/0412","Toyota Hilux Double Cabin (12 unit) — kendaraan site","MR0HA3CD-2026-B12","FA-500134412",
        "IDR",7_440_000_000,1_488_000_000,24,"0.0795",dt.date(2026,2,1))
sql.append(insert("leasing_contract", contracts))
sql.append(insert("leasing_installment", inst))

# ---------------------------------------------------------------- lampiran, log, riwayat
sql.append(insert("attachment", atts))
for l in logs:
    l.setdefault("created_at", dt.datetime(2026,9,1))
sql.append(insert("approval_log", logs))

sql.append(insert("integration_log", [
 dict(system="SAP_BP", endpoint="GET /sap/bp?type=related-party", direction="IN", status_code=200, success=True,
      duration_ms=842, records=6, request=None, response=None, error=None, created_at=dt.datetime(2026,9,24,5,0,3)),
 dict(system="PAMAFIX_AUTH", endpoint="GET /pamafix/users?module=FUNDING", direction="IN", status_code=200, success=True,
      duration_ms=411, records=7, request=None, response=None, error=None, created_at=dt.datetime(2026,9,24,5,10,1)),
 dict(system="PAMAFIX_PTP", endpoint="GET /noi?status=VERIFIED_WAITING_PAYMENT", direction="IN", status_code=200, success=True,
      duration_ms=1204, records=0, request=None, response=None, error=None, created_at=dt.datetime(2026,9,24,8,45,0)),
 dict(system="SAP_FI", endpoint="GET /sap/fi/clearing?doc_type=DZ", direction="IN", status_code=504, success=False,
      duration_ms=30000, records=0, request=None, response=None,
      error="Timeout 30 detik — retry 2s/4s/8s gagal, circuit breaker terbuka 5 menit. Jalur input manual tetap tersedia.",
      created_at=dt.datetime(2026,9,24,8,0,0)),
 dict(system="PAMAFIX_OTC", endpoint="POST /invoice", direction="OUT", status_code=201, success=True, duration_ms=688,
      records=1, request=None, response=None, error=None, created_at=dt.datetime(2026,9,9,9,25,0)),
 dict(system="SMTP", endpoint="smtp.pama-demo.id:587", direction="OUT", status_code=250, success=True, duration_ms=233,
      records=4, request=None, response=None, error=None, created_at=dt.datetime(2026,9,24,6,0,5)),
]))
job_runs = []
for name, when, status, msg in [
    ("SyncSapRelatedPartyJob", dt.datetime(2026,9,24,5,0), "SUCCESS", "6 baris · 0 baru · 0 dinonaktifkan"),
    ("SyncPamafixUserJob", dt.datetime(2026,9,24,5,10), "SUCCESS", "7 user · 9 role"),
    ("ReminderDispatchJob", dt.datetime(2026,9,24,6,0), "SUCCESS", "4 email terkirim"),
    ("InvoiceInterestGeneratorJob", dt.datetime(2026,9,24,6,0), "SUCCESS", "1 draft tagihan dibuat"),
    ("SyncSapSettlementJob", dt.datetime(2026,9,24,8,0), "FAILED", "Timeout SAP FI — lihat Monitoring Integrasi"),
    ("SyncNoiDrawdownJob", dt.datetime(2026,9,24,8,45), "SUCCESS", "0 NOI baru"),
    ("FacilityExpiryJob", dt.datetime(2026,9,24,4,0), "SUCCESS", "0 fasilitas kadaluarsa"),
    ("InterestPeriodRolloverJob", dt.datetime(2026,9,24,3,0), "SUCCESS", "Dilewati — menunggu konfirmasi Treasury"),
]:
    job_runs.append(dict(job_name=name, started_at=when, finished_at=when + dt.timedelta(seconds=4),
                         status=status, message=msg))
sql.append(insert("job_run", job_runs))

rem = []
def remind(code, key, fac, subject, body, recipients, when):
    rem.append(dict(rule_code=code, dedupe_key=key, facility_id=FAC[fac]["id"], entity_type="FACILITY",
        entity_id=FAC[fac]["id"], subject=subject, body=body, recipients=recipients, status="SENT", attempt=1,
        error=None, sent_at=when))
remind("R3","R3|KPP|T6|2026-09-15","KPP","[LMS] Bunga jatuh tempo 15 Sep 2026 — Fasilitas 234004",
       "Bunga tranche #6 periode 15 Jun – 15 Sep 2026 sebesar USD 60,877.81 (netto USD 51,746.13) jatuh tempo 15 Sep 2026.",
       ["treasury@pama-demo.id","finance@kpp-demo.id"], dt.datetime(2026,9,8,6,0))
remind("R2","R2|SJR|2026-12-31","SJR","[LMS] Fasilitas ICL-SJR-2024-001 berakhir 31 Des 2026",
       "Fasilitas PT Sumbawa Jutaraya berakhir dalam 98 hari. Mohon persiapkan perpanjangan (amandemen tenor) bila diperlukan.",
       ["treasury@pama-demo.id","finance@sjr-demo.id","treasury@sjr-demo.id"], dt.datetime(2026,9,24,6,0))
remind("R1","R1|TTA|T1|2026-10-06","TTA","[LMS] Outstanding jatuh tempo 6 Okt 2026 — ICL-TTA-2023-001",
       "Outstanding tranche #1 USD 8,000,000.00 jatuh tempo 6 Okt 2026.",
       ["treasury@pama-demo.id","treasury@tta-demo.id"], dt.datetime(2026,9,24,6,0))
remind("R6","R6|KPP|T6|2026-09-15","KPP","[LMS] Overdue — tranche #6 fasilitas 234004",
       "Periode bunga tranche #6 berakhir 15 Sep 2026 tanpa pelunasan / rollover tercatat.",
       ["treasury@pama-demo.id","finance@kpp-demo.id"], dt.datetime(2026,9,24,6,0))
sql.append(insert("reminder_log", rem))

for t in AUDITED:
    sql.append(f"alter table {t} enable trigger trg_audit_{t};")
sql.append("commit;")

open(OUT, "w", encoding="utf-8").write("\n".join(sql) + "\n")
open("scripts/golden-kpp-234004.tsv", "w", encoding="utf-8").write(
    "excel_row\ttranche\ttype\tbase\tbenchmark_rate\tmargin\tdays\texcel_interest\tlms_interest\tflag\n" +
    "\n".join("\t".join(str(c) for c in g) for g in golden) + "\n")
print(f"OK — {len(TX)} transaksi ({len(golden)} baris KPP lolos uji emas), {len(rate_rows)} rate, {len(TR)} tranche -> {OUT}")
