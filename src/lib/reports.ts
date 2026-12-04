import "server-only";
import Decimal from "decimal.js";
import { db } from "@/lib/supabase/server";
import { FACILITY_COLS, TRANCHE_COLS, TXN_COLS, type Facility, type Tranche, type Txn } from "@/lib/data/cols";
import { drawdownLabelsFor } from "@/lib/data/txn";
import type { XCol } from "@/lib/excel";
import { today } from "@/lib/today";
import { daysBetween } from "@/lib/calc/engine";
import { loadCashOverview } from "@/lib/data/bank-cash-load";
import { feeRecapRows, summaryReportRows } from "@/lib/data/bank-cash-overview";
import type { Role } from "@/lib/rbac";
import { BENCHMARK_LABEL, FACILITY_TYPE_LABEL, PARTY_TYPE_LABEL, SOURCE_LABEL, TXN_TYPE_LABEL } from "@/lib/format";

export type ReportFilter = { from?: string; to?: string; party?: string; ccy?: string; facility?: string; asOf?: string; status?: string };
export type ReportResult = { columns: XCol[]; rows: Record<string, unknown>[]; totals?: string[]; note?: string };
export type ReportDef = {
  id: string; name: string; desc: string; formats: ("xlsx" | "pdf")[]; audience: string; category: string;
  source: "ok" | "sebagian" | "asumsi" | "turunan"; filters: (keyof ReportFilter)[]; required?: (keyof ReportFilter)[];
  roles?: Role[]; run: (f: ReportFilter) => Promise<ReportResult>;
};

const D = (v: unknown) => new Decimal((v as string) ?? 0);

async function facilities(f: ReportFilter): Promise<Facility[]> {
  let q = db().from("v_facility_position").select(FACILITY_COLS).neq("status", "CANCELLED");
  if (f.party) q = q.eq("related_party_id", f.party);
  if (f.ccy) q = q.eq("currency_code", f.ccy);
  if (f.status) q = q.eq("status", f.status);
  const { data } = await q.order("agreement_number");
  return (data ?? []) as unknown as Facility[];
}

async function txns(f: ReportFilter, extra?: (q: ReturnType<typeof base>) => ReturnType<typeof base>) {
  function base() {
    let q = db().from("loan_transaction").select(`${TXN_COLS}, loan_facility!inner(agreement_number, currency_code, related_party_id, related_party(party_name, short_name, tax_id))`).eq("is_deleted", false);
    if (f.facility) q = q.eq("facility_id", f.facility);
    if (f.party) q = q.eq("loan_facility.related_party_id", f.party);
    if (f.ccy) q = q.eq("currency_code", f.ccy);
    return q;
  }
  const q = extra ? extra(base()) : base();
  const { data } = await q.order("facility_id").order("line_no");
  return (data ?? []) as unknown as (Txn & { loan_facility: { agreement_number: string; currency_code: string; related_party: { party_name: string; short_name: string | null; tax_id: string | null } } })[];
}

const MONEY = "money" as const;

export const REPORTS: ReportDef[] = [
  {
    id: "RPT-01", name: "Treasury Report — Intercompany", desc: "Posisi fasilitas & outstanding seluruh related party per tanggal.",
    formats: ["xlsx", "pdf"], audience: "Treasury Manager, Manajemen", category: "Posisi & Fasilitas", source: "ok",
    filters: ["party", "ccy", "status"],
    run: async (f) => {
      const rows = (await facilities(f)).map((x) => ({
        party: x.party_name, sap: x.sap_party_number, ptype: x.party_type ? PARTY_TYPE_LABEL[x.party_type] : "", agreement: x.agreement_number,
        type: FACILITY_TYPE_LABEL[x.facility_type], ccy: x.currency_code, plafond: x.plafond_amount, outstanding: x.outstanding_amount,
        undrawn: x.undrawn_amount, util: x.utilization_pct, bench: BENCHMARK_LABEL[x.benchmark_type], margin: x.margin_rate,
        start: x.start_date, end: x.end_date, amend: x.current_amendment_no, status: x.status,
      }));
      return {
        note: "FORMAT FINAL MENUNGGU OQ-10 — versi draft disusun dari kolom daftar Fasilitas. Minta contoh Treasury Report existing saat UAT.",
        columns: [
          { header: "Related Party", key: "party", width: 32 }, { header: "BP Number", key: "sap", width: 13 }, { header: "Tipe", key: "ptype" },
          { header: "Agreement", key: "agreement", width: 18 }, { header: "Jenis", key: "type" }, { header: "Mata Uang", key: "ccy", width: 9 },
          { header: "Plafon", key: "plafond", type: MONEY, width: 20 }, { header: "Outstanding", key: "outstanding", type: MONEY, width: 20 },
          { header: "Undrawn", key: "undrawn", type: MONEY, width: 20 }, { header: "Utilisasi", key: "util", type: "pct" },
          { header: "Benchmark", key: "bench" }, { header: "Margin", key: "margin", type: "rate" }, { header: "Mulai", key: "start", type: "date" },
          { header: "Akhir", key: "end", type: "date" }, { header: "Amandemen ke-", key: "amend", type: "int" }, { header: "Status", key: "status" },
        ],
        rows, totals: ["plafond", "outstanding", "undrawn"],
      };
    },
  },
  {
    id: "RPT-02", name: "Working Paper per Related Party", desc: "Replika kertas kerja lengkap dengan kolom bergrup Settlement & Interest Rate.",
    formats: ["xlsx"], audience: "Treasury Admin, Auditor", category: "Transaksi & Bunga", source: "sebagian", filters: ["facility", "from", "to"], required: ["facility"],
    run: async (f) => {
      const list = await txns(f, (q) => {
        if (f.from) q = q.gte("disbursement_date", f.from);
        if (f.to) q = q.lte("disbursement_date", f.to);
        return q;
      });
      return {
        columns: wpColumns(),
        rows: await wpRowsWithLabels(list.filter((t) => t.status !== "REVERSED" && t.txn_type !== "REVERSAL")),
        totals: ["drawdown", "principal", "interest", "wht", "total"],
        note: "Baris REVERSED dan pembaliknya dikecualikan (saling meniadakan). Formula SUM hanya menyapu baris data.",
      };
    },
  },
  {
    id: "RPT-03", name: "Summarize Intercoy Loan", desc: "Tabel konsolidasi seluruh fasilitas intercompany.",
    formats: ["xlsx", "pdf"], audience: "Treasury, Manajemen", category: "Posisi & Fasilitas", source: "sebagian", filters: ["party", "ccy", "status"],
    run: async (f) => {
      const rows = (await facilities(f)).map((x) => ({
        party: x.party_name, sap: x.sap_party_number, agreement: x.agreement_number, plafond: x.plafond_amount, period: `${x.start_date} – ${x.end_date}`,
        outstanding: x.outstanding_amount, undrawn: x.undrawn_amount, margin: x.margin_rate, amend: x.current_amendment_no, ccy: x.currency_code,
      }));
      return {
        columns: [
          { header: "Nama Subsidiaries", key: "party", width: 32 }, { header: "Nomor Subsidiaries", key: "sap", width: 14 }, { header: "Agreement", key: "agreement" },
          { header: "Mata Uang", key: "ccy", width: 9 }, { header: "Plafon Fasilitas", key: "plafond", type: MONEY, width: 20 }, { header: "Periode Loan", key: "period", width: 24 },
          { header: "Amount Outstanding", key: "outstanding", type: MONEY, width: 20 }, { header: "Amount Undrawn", key: "undrawn", type: MONEY, width: 20 },
          { header: "Margin Rate", key: "margin", type: "rate" }, { header: "Amendment ke-", key: "amend", type: "int" },
        ],
        rows, totals: ["plafond", "outstanding", "undrawn"],
      };
    },
  },
  {
    id: "RPT-04", name: "Interest Schedule Report", desc: "Jadwal bunga per periode per fasilitas, termasuk WHT dan status tagihan.",
    formats: ["xlsx"], audience: "Treasury, PIC Invoice", category: "Transaksi & Bunga", source: "turunan", filters: ["from", "to", "party", "ccy"],
    run: async (f) => {
      const list = await txns(f, (q) => {
        q = q.eq("is_period_row", true).in("status", ["POSTED", "VERIFIED", "DRAFT"]);
        if (f.from) q = q.gte("due_date", f.from);
        if (f.to) q = q.lte("due_date", f.to);
        return q;
      });
      const { data: qs } = await db().from("invoice_interest_queue").select("transaction_id, status, otc_invoice_number").eq("is_deleted", false).neq("status", "REJECTED");
      const qm = new Map((qs ?? []).map((x) => [x.transaction_id, x]));
      return {
        columns: [
          { header: "Related Party", key: "party", width: 26 }, { header: "Agreement", key: "agreement" }, { header: "Periode mulai", key: "start", type: "date" },
          { header: "Jatuh tempo", key: "due", type: "date" }, { header: "Days", key: "days", type: "int" }, { header: "Basis bunga", key: "base", type: MONEY, width: 18 },
          { header: "Benchmark", key: "bench", type: "rate" }, { header: "Margin", key: "margin", type: "rate" }, { header: "Efektif", key: "eff", type: "rate" },
          { header: "Bunga bruto", key: "gross", type: MONEY, width: 16 }, { header: "WHT", key: "wht", type: MONEY, width: 14 }, { header: "Bunga netto", key: "net", type: MONEY, width: 16 },
          { header: "Status transaksi", key: "status" }, { header: "Status tagihan", key: "inv" }, { header: "No. invoice OTC", key: "otc" },
        ],
        rows: list.map((t) => ({
          party: t.loan_facility.related_party.party_name, agreement: t.loan_facility.agreement_number, start: t.disbursement_date, due: t.due_date, days: t.days,
          base: t.interest_base_amount, bench: t.benchmark_rate, margin: t.margin_rate, eff: t.effective_rate, gross: t.interest_amount, wht: t.wht_amount,
          net: D(t.interest_amount).plus(D(t.wht_amount)).toFixed(4), status: t.status, inv: qm.get(t.id)?.status ?? "Belum dibuat", otc: qm.get(t.id)?.otc_invoice_number ?? "",
        })),
        totals: ["gross", "wht", "net"],
      };
    },
  },
  {
    id: "RPT-05", name: "Aging Outstanding Report", desc: "Outstanding tiap penarikan dikelompokkan berdasarkan umur sejak jatuh tempo periode terakhir.",
    formats: ["xlsx"], audience: "Treasury Manager", category: "Risiko", source: "turunan", filters: ["asOf", "party", "ccy"],
    run: async (f) => {
      const asOf = f.asOf || today();
      const fac = new Map((await facilities(f)).map((x) => [x.id, x]));
      const { data } = await db().from("v_tranche_position").select(TRANCHE_COLS).eq("status", "OPEN");
      const labels = await drawdownLabelsFor([...fac.keys()]);
      const rows = ((data ?? []) as unknown as Tranche[]).filter((t) => fac.has(t.facility_id)).map((t) => {
        const fx = fac.get(t.facility_id)!;
        const age = t.last_period_end ? daysBetween(t.last_period_end, asOf) : 0;
        const bucket = age <= 0 ? "Belum jatuh tempo" : age <= 30 ? "1–30 hari" : age <= 60 ? "31–60 hari" : age <= 90 ? "61–90 hari" : "> 90 hari";
        return { party: fx.party_name, agreement: fx.agreement_number, tranche: labels.get(t.id), disb: t.disbursement_date, due: t.last_period_end, ccy: fx.currency_code,
          outstanding: t.outstanding_principal, age: Math.max(0, age), bucket };
      });
      return {
        columns: [
          { header: "Related Party", key: "party", width: 28 }, { header: "Agreement", key: "agreement" }, { header: "Penarikan", key: "tranche", width: 28 },
          { header: "Pencairan", key: "disb", type: "date" }, { header: "Jatuh tempo periode", key: "due", type: "date" }, { header: "Mata Uang", key: "ccy" },
          { header: "Outstanding pokok", key: "outstanding", type: MONEY, width: 20 }, { header: "Umur (hari)", key: "age", type: "int" }, { header: "Bucket", key: "bucket", width: 18 },
        ],
        rows, totals: ["outstanding"], note: `Posisi per ${asOf}. Tidak ada penalti — keterlambatan diselesaikan lewat rollover bunga.`,
      };
    },
  },
  {
    id: "RPT-06", name: "Drawdown & Settlement History", desc: "Riwayat seluruh transaksi dengan referensi NOI / SAP / invoice dan sumber data.",
    formats: ["xlsx"], audience: "Treasury, Auditor", category: "Transaksi & Bunga", source: "turunan", filters: ["from", "to", "party", "ccy"], required: ["from", "to"],
    run: async (f) => {
      const list = await txns(f, (q) => {
        if (f.from) q = q.gte("disbursement_date", f.from);
        if (f.to) q = q.lte("disbursement_date", f.to);
        return q;
      });
      return {
        columns: [
          { header: "Tanggal", key: "date", type: "date" }, { header: "Jenis", key: "type" }, { header: "Related Party", key: "party", width: 26 },
          { header: "Agreement", key: "agreement" }, { header: "Baris", key: "line", type: "int" }, { header: "Drawdown", key: "drawdown", type: MONEY, width: 16 },
          { header: "Principal", key: "principal", type: MONEY, width: 16 }, { header: "Interest", key: "interest", type: MONEY, width: 14 },
          { header: "WHT", key: "wht", type: MONEY, width: 13 }, { header: "Total", key: "total", type: MONEY, width: 16 }, { header: "Referensi", key: "ref", width: 20 },
          { header: "No. invoice OTC", key: "otc" }, { header: "Sumber", key: "source" }, { header: "Alasan manual", key: "reason", width: 30 }, { header: "Status", key: "status" },
        ],
        rows: list.map((t) => ({
          date: t.disbursement_date, type: TXN_TYPE_LABEL[t.txn_type], party: t.loan_facility.related_party.party_name, agreement: t.loan_facility.agreement_number,
          line: t.line_no, drawdown: t.drawdown_amount, principal: t.settlement_principal, interest: t.interest_amount, wht: t.wht_amount, total: t.total_settlement,
          ref: t.external_ref ?? "", otc: t.otc_invoice_number ?? "", source: SOURCE_LABEL[t.source_flag], reason: t.manual_reason ?? "", status: t.status,
        })),
      };
    },
  },
  {
    id: "RPT-07", name: "Facility Utilization Report", desc: "Plafon, outstanding, undrawn, utilisasi, dan sisa umur per fasilitas.",
    formats: ["xlsx"], audience: "Treasury Manager", category: "Posisi & Fasilitas", source: "turunan", filters: ["party", "ccy"],
    run: async (f) => ({
      columns: [
        { header: "Related Party", key: "party", width: 28 }, { header: "Agreement", key: "agreement" }, { header: "Jenis", key: "type" }, { header: "Mata Uang", key: "ccy" },
        { header: "Plafon", key: "plafond", type: MONEY, width: 18 }, { header: "Outstanding", key: "outstanding", type: MONEY, width: 18 }, { header: "Undrawn", key: "undrawn", type: MONEY, width: 18 },
        { header: "Utilisasi", key: "util", type: "pct" }, { header: "Total penarikan", key: "drawn", type: MONEY, width: 18 }, { header: "Penarikan terbuka", key: "open", type: "int" },
        { header: "Sisa umur (hari)", key: "days", type: "int" },
      ],
      rows: (await facilities({ ...f, status: "ACTIVE" })).map((x) => ({
        party: x.party_name, agreement: x.agreement_number, type: FACILITY_TYPE_LABEL[x.facility_type], ccy: x.currency_code, plafond: x.plafond_amount,
        outstanding: x.outstanding_amount, undrawn: x.undrawn_amount, util: x.utilization_pct, drawn: x.total_drawn_amount, open: x.open_tranches, days: x.days_to_expiry,
      })),
      totals: ["plafond", "outstanding", "undrawn"],
    }),
  },
  {
    id: "RPT-08", name: "Amendment History Report", desc: "Riwayat amandemen seluruh fasilitas — nilai lama → baru.",
    formats: ["xlsx"], audience: "Auditor, Treasury", category: "Perubahan", source: "turunan", filters: ["from", "to", "party"],
    run: async (f) => {
      let q = db().from("facility_amendment").select("*, old_plafond_amount::text, new_plafond_amount::text, old_margin_rate::text, new_margin_rate::text, loan_facility!inner(agreement_number, related_party_id, related_party(party_name))");
      if (f.from) q = q.gte("amendment_date", f.from);
      if (f.to) q = q.lte("amendment_date", f.to);
      if (f.party) q = q.eq("loan_facility.related_party_id", f.party);
      const { data } = await q.order("amendment_date");
      const { data: users } = await db().from("app_user").select("id, full_name");
      const who = new Map((users ?? []).map((u) => [u.id, u.full_name]));
      return {
        columns: [
          { header: "Related Party", key: "party", width: 28 }, { header: "Agreement", key: "agreement" }, { header: "Ke-", key: "no", type: "int" }, { header: "Jenis", key: "type" },
          { header: "Tanggal", key: "date", type: "date" }, { header: "Berlaku", key: "eff", type: "date" }, { header: "Nilai lama", key: "old", width: 22 }, { header: "Nilai baru", key: "new", width: 22 },
          { header: "Narasi", key: "narrative", width: 40 }, { header: "Dicatat oleh", key: "by", width: 20 },
        ],
        rows: (data ?? []).map((a) => {
          const pair = a.amendment_type === "AMOUNT" ? [a.old_plafond_amount, a.new_plafond_amount] : a.amendment_type === "TENOR" ? [a.old_end_date, a.new_end_date]
            : a.amendment_type === "MARGIN_RATE" ? [`${D(a.old_margin_rate).times(100)}%`, `${D(a.new_margin_rate).times(100)}%`] : a.amendment_type === "BENCHMARK" ? [a.old_benchmark_type, a.new_benchmark_type] : ["", ""];
          return { party: a.loan_facility.related_party.party_name, agreement: a.loan_facility.agreement_number, no: a.amendment_no, type: a.amendment_type,
            date: a.amendment_date, eff: a.effective_from, old: pair[0], new: pair[1], narrative: a.narrative, by: a.created_by ? who.get(a.created_by) : "" };
        }),
      };
    },
  },
  {
    id: "RPT-09", name: "Summary Bank Loan Cash", desc: "Plafon, outstanding, undrawn, utilisasi, margin, fee bulan tertutup terakhir, dan jatuh tempo terdekat per fasilitas. Satu mata uang per laporan.",
    formats: ["xlsx"], audience: "Treasury, Treasury Manager", category: "Bank & Leasing", source: "ok", filters: ["ccy"], required: ["ccy"],
    run: async (f) => {
      const { inputs, months } = f.ccy ? await loadCashOverview() : { inputs: [], months: [] };
      return {
        columns: [
          { header: "Bank", key: "bank", width: 30 }, { header: "Perjanjian", key: "agreement", width: 22 }, { header: "Jenis", key: "type" }, { header: "Status", key: "status" },
          { header: "Mata uang", key: "ccy" }, { header: "Plafon", key: "plafond", type: MONEY, width: 18 }, { header: "Outstanding", key: "outstanding", type: MONEY, width: 18 },
          { header: "Undrawn", key: "undrawn", type: MONEY, width: 18 }, { header: "Utilisasi %", key: "util", type: "pct" }, { header: "Margin", key: "margins", width: 28 },
          { header: "Bulan fee tertutup", key: "feeMonth", type: "date" }, { header: "Fee undrawn", key: "feeUndrawn", type: MONEY, width: 16 },
          { header: "Fee utilisasi", key: "feeUtilization", type: MONEY, width: 16 }, { header: "Fee resmi", key: "feeOfficial", type: MONEY, width: 16 },
          { header: "Jatuh tempo terdekat", key: "nextDue", type: "date" },
        ],
        rows: summaryReportRows(inputs, months, today(), f.ccy!),
        totals: ["plafond", "outstanding", "undrawn"], note: "Angka dihitung dari mesin hitung yang sama dengan layar fasilitas. Fee resmi kosong bila dasar fee belum ditetapkan.",
      };
    },
  },
  {
    id: "RPT-10", name: "Leasing Installment Report", desc: "Jadwal vs realisasi cicilan dan posisi aset.",
    formats: ["xlsx"], audience: "Treasury", category: "Bank & Leasing", source: "asumsi", filters: ["from", "to", "ccy"],
    run: async (f) => {
      let q = db().from("leasing_installment").select("installment_no, due_date, principal::text, interest::text, paid_date, paid_amount::text, payment_ref, leasing_contract!inner(contract_number, asset_description, fixed_asset_number, currency_code, lessor(name))");
      if (f.from) q = q.gte("due_date", f.from);
      if (f.to) q = q.lte("due_date", f.to);
      if (f.ccy) q = q.eq("leasing_contract.currency_code", f.ccy);
      const { data } = await q.order("due_date");
      type R = { installment_no: number; due_date: string; principal: string; interest: string; paid_date: string | null; paid_amount: string | null; leasing_contract: { contract_number: string; asset_description: string; fixed_asset_number: string | null; lessor: { name: string } } };
      return {
        columns: [
          { header: "Lembaga", key: "lessor", width: 28 }, { header: "Kontrak", key: "contract", width: 20 }, { header: "Aset", key: "asset", width: 32 }, { header: "FA SAP", key: "fa" },
          { header: "Ke-", key: "no", type: "int" }, { header: "Jatuh tempo", key: "due", type: "date" }, { header: "Pokok", key: "p", type: MONEY, width: 16 },
          { header: "Bunga", key: "i", type: MONEY, width: 14 }, { header: "Cicilan", key: "tot", type: MONEY, width: 16 }, { header: "Dibayar", key: "paid", type: "date" }, { header: "Realisasi", key: "real", type: MONEY, width: 16 },
        ],
        rows: ((data ?? []) as unknown as R[]).map((r) => ({
          lessor: r.leasing_contract.lessor.name, contract: r.leasing_contract.contract_number, asset: r.leasing_contract.asset_description, fa: r.leasing_contract.fixed_asset_number,
          no: r.installment_no, due: r.due_date, p: r.principal, i: r.interest, tot: D(r.principal).plus(D(r.interest)).toFixed(4), paid: r.paid_date, real: r.paid_amount ?? "",
        })),
        totals: ["p", "i", "tot", "real"], note: "Modul Leasing berbasis ASUMSI — belum divalidasi user.",
      };
    },
  },
  {
    id: "RPT-15", name: "Bank Loan Non-Cash Report", desc: "Daftar bank garansi & LC aktif, nilai jaminan, dan jatuh tempo — monitoring murni, bukan pembayaran.",
    formats: ["xlsx"], audience: "Treasury", category: "Bank & Leasing", source: "asumsi", filters: ["ccy", "status"],
    run: async (f) => {
      let q = db().from("bank_noncash_facility").select("instrument_type, instrument_number, beneficiary_name, guarantee_amount::text, currency_code, issue_date, expiry_date, status, released_date, bank(name)").eq("is_deleted", false);
      if (f.ccy) q = q.eq("currency_code", f.ccy);
      if (f.status) q = q.eq("status", f.status);
      const { data } = await q.order("expiry_date");
      const t = today();
      type R = { instrument_type: string; instrument_number: string; beneficiary_name: string; guarantee_amount: string; currency_code: string; issue_date: string; expiry_date: string; status: string; released_date: string | null; bank: { name: string } };
      return {
        columns: [
          { header: "Bank", key: "bank", width: 28 }, { header: "Jenis", key: "type" }, { header: "No. Instrumen", key: "no", width: 22 },
          { header: "Customer/Beneficiary", key: "party", width: 32 }, { header: "Nilai Jaminan", key: "amt", type: MONEY, width: 18 }, { header: "Mata Uang", key: "ccy" },
          { header: "Terbit", key: "issue", type: "date" }, { header: "Jatuh Tempo", key: "expiry", type: "date" }, { header: "Sisa hari", key: "days", type: "int" },
          { header: "Status", key: "status" }, { header: "Tanggal Selesai", key: "released", type: "date" },
        ],
        rows: ((data ?? []) as unknown as R[]).map((n) => ({
          bank: n.bank.name, type: n.instrument_type === "LC" ? "Letter of Credit" : "Bank Garansi", no: n.instrument_number, party: n.beneficiary_name,
          amt: n.guarantee_amount, ccy: n.currency_code, issue: n.issue_date, expiry: n.expiry_date,
          days: n.status === "ACTIVE" ? daysBetween(t, n.expiry_date) : 0, status: n.status, released: n.released_date,
        })),
        totals: ["amt"], note: "Modul Bank Loan Non-Cash berbasis ASUMSI (OQ-27) — tidak ada approval maupun perhitungan bunga, murni monitoring.",
      };
    },
  },
  {
    id: "RPT-16", name: "Rekap Accrued Commitment Fee", desc: "Snapshot akhir bulan commitment fee bank cash: fee berdasar undrawn, berdasar utilisasi, jumlah resmi, dan penyesuaian.",
    formats: ["xlsx"], audience: "Accounting, Treasury", category: "Bank & Leasing", source: "turunan", filters: ["from", "to", "ccy"], required: ["ccy"],
    run: async (f) => {
      const { months } = f.ccy ? await loadCashOverview() : { months: [] };
      return {
        columns: [
          { header: "Bank", key: "bank", width: 30 }, { header: "Perjanjian", key: "agreement", width: 22 }, { header: "Mata uang", key: "ccy" }, { header: "Akhir bulan", key: "month", type: "date" },
          { header: "Fee undrawn", key: "feeUndrawn", type: MONEY, width: 16 }, { header: "Fee utilisasi", key: "feeUtilization", type: MONEY, width: 16 },
          { header: "Jumlah resmi", key: "official", type: MONEY, width: 16 }, { header: "Penyesuaian", key: "adjustment", type: MONEY, width: 16 },
        ],
        rows: feeRecapRows(months, { ccy: f.ccy, from: f.from, to: f.to }),
        totals: ["official", "adjustment"], note: "Hanya bulan yang sudah ditutup. Jumlah resmi kosong selama dasar fee belum ditetapkan Treasury.",
      };
    },
  },
  {
    id: "RPT-12", name: "WHT Report", desc: "Rekap withholding tax atas bunga per periode untuk pelaporan pajak.",
    formats: ["xlsx"], audience: "Tim Pajak, PIC Invoice", category: "Pajak", source: "turunan", filters: ["from", "to", "party", "ccy"], required: ["from", "to"],
    run: async (f) => {
      const list = await txns(f, (q) => {
        q = q.eq("status", "POSTED").gt("interest_amount", 0);
        if (f.from) q = q.gte("due_date", f.from);
        if (f.to) q = q.lte("due_date", f.to);
        return q;
      });
      return {
        columns: [
          { header: "Periode pajak", key: "period" }, { header: "Related Party", key: "party", width: 28 }, { header: "NPWP", key: "npwp", width: 22 },
          { header: "Agreement", key: "agreement" }, { header: "Baris", key: "line", type: "int" }, { header: "No. invoice", key: "invoice", width: 18 },
          { header: "Tanggal", key: "date", type: "date" }, { header: "Mata Uang", key: "ccy" }, { header: "DPP (bunga bruto)", key: "dpp", type: MONEY, width: 18 },
          { header: "Tarif", key: "rate", type: "rate" }, { header: "WHT", key: "wht", type: MONEY, width: 16 }, { header: "No. bukti potong", key: "slip", width: 18 },
        ],
        rows: list.map((t) => ({
          period: t.due_date.slice(0, 7), party: t.loan_facility.related_party.party_name, npwp: t.loan_facility.related_party.tax_id, agreement: t.loan_facility.agreement_number,
          line: t.line_no, invoice: t.otc_invoice_number ?? "", date: t.due_date, ccy: t.currency_code, dpp: t.interest_amount, rate: "0.15",
          wht: D(t.wht_amount).abs().toFixed(4), // POSITIF di laporan pajak; di basis data disimpan negatif (AM-3)
          slip: "",
        })),
        totals: ["dpp", "wht"], note: "WHT ditampilkan POSITIF di laporan pajak; disimpan negatif di basis data (AM-3). Nomor bukti potong diisi manual bila dikelola di luar LMS.",
      };
    },
  },
  {
    id: "RPT-13", name: "Audit Trail Report", desc: "Log seluruh perubahan data — siapa, kapan, nilai sebelum → sesudah.",
    formats: ["xlsx", "pdf"], audience: "Auditor", category: "Audit", source: "turunan", filters: ["from", "to"], required: ["from", "to"],
    run: async (f) => {
      let q = db().from("audit_log").select("*").order("created_at", { ascending: false }).limit(5000);
      if (f.from) q = q.gte("created_at", f.from);
      if (f.to) q = q.lte("created_at", f.to + "T23:59:59");
      const { data } = await q;
      return {
        columns: [
          { header: "Waktu (UTC)", key: "at", width: 22 }, { header: "Siapa", key: "who", width: 22 }, { header: "Entitas", key: "entity", width: 22 },
          { header: "ID", key: "id", width: 38 }, { header: "Aksi", key: "action" }, { header: "Perubahan", key: "changes", width: 80 },
        ],
        rows: (data ?? []).map((a) => ({ at: a.created_at, who: a.actor_name ?? "Sistem", entity: a.entity_type, id: a.entity_id, action: a.action, changes: JSON.stringify(a.changes ?? {}).slice(0, 2000) })),
      };
    },
  },
  {
    id: "RPT-14", name: "Reminder Log Report", desc: "Riwayat pengiriman pengingat ke PAMA dan related party.",
    formats: ["xlsx"], audience: "Treasury, Auditor", category: "Audit", source: "turunan", filters: ["from", "to"],
    run: async (f) => {
      let q = db().from("reminder_log").select("*, loan_facility(agreement_number)").order("sent_at", { ascending: false });
      if (f.from) q = q.gte("sent_at", f.from);
      if (f.to) q = q.lte("sent_at", f.to + "T23:59:59");
      const { data } = await q;
      return {
        columns: [
          { header: "Waktu", key: "at", width: 22 }, { header: "Aturan", key: "rule" }, { header: "Agreement", key: "agreement" }, { header: "Subjek", key: "subject", width: 50 },
          { header: "Penerima", key: "to", width: 50 }, { header: "Percobaan", key: "attempt", type: "int" }, { header: "Status", key: "status" }, { header: "Galat", key: "error", width: 30 },
        ],
        rows: (data ?? []).map((r) => ({ at: r.sent_at, rule: r.rule_code, agreement: r.loan_facility?.agreement_number, subject: r.subject, to: (r.recipients as string[]).join(", "), attempt: r.attempt, status: r.status, error: r.error })),
      };
    },
  },
];

export function wpColumns(): XCol[] {
  return [
    { header: "Ln", key: "line", type: "int", width: 6 }, { header: "Penarikan", key: "tranche", width: 28 }, { header: "Jenis", key: "type", width: 14 },
    { header: "Notice Date", key: "notice", type: "date" }, { header: "Disbursement Date", key: "disb", type: "date" }, { header: "Due Date", key: "due", type: "date" },
    { header: "Drawdown Loan", key: "drawdown", type: "money", width: 18 },
    { header: "Principal", key: "principal", type: "money", width: 18, group: "Settlement" },
    { header: "Interest", key: "interest", type: "money", width: 16, group: "Settlement" },
    { header: "WHT Tax", key: "wht", type: "money", width: 14, group: "Settlement" },
    { header: "Total Settlement", key: "total", type: "money", width: 18 },
    { header: "Benchmark", key: "bench", type: "rate", group: "Interest Rate" },
    { header: "+ Spread", key: "eff", type: "rate", group: "Interest Rate" },
    { header: "Days", key: "days", type: "int", width: 7 }, { header: "Rate Based", key: "rbd", type: "date" },
    { header: "Basis bunga", key: "base", type: "money", width: 18 }, { header: "Referensi", key: "ref", width: 18 }, { header: "Status", key: "status" },
  ];
}

async function wpRowsWithLabels(list: Txn[]) {
  const labels = await drawdownLabelsFor(list.map((t) => t.facility_id));
  return list.map((t) => wpRow({ ...t, drawdown_label: t.tranche_id ? labels.get(t.tranche_id) : undefined }));
}

export function wpRow(t: Txn & { drawdown_label?: string }): Record<string, unknown> {
  return {
    line: t.line_no, tranche: t.drawdown_label ?? "", type: TXN_TYPE_LABEL[t.txn_type], notice: t.notice_date, disb: t.disbursement_date, due: t.due_date,
    drawdown: D(t.drawdown_amount).isZero() ? "" : t.drawdown_amount, principal: D(t.settlement_principal).isZero() ? "" : t.settlement_principal,
    interest: t.interest_amount, wht: t.wht_amount, total: t.total_settlement, bench: t.benchmark_rate, eff: t.effective_rate, days: t.days, rbd: t.rate_based_date,
    base: t.interest_base_amount, ref: t.external_ref ?? "", status: t.status,
  };
}

export function reportById(id: string) {
  return REPORTS.find((r) => r.id === id);
}
