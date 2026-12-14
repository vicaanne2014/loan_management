import { NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { can, type Permission } from "@/lib/rbac";
import { db } from "@/lib/supabase/server";
import { buildXlsx, xlsxResponse, type XCol } from "@/lib/excel";
import { FACILITY_COLS, RATE_COLS, type Facility } from "@/lib/data/cols";
import { listTranches, listTransactions } from "@/lib/data/txn";
import { drawdownLabels } from "@/lib/drawdown-label";
import { reportById, wpColumns, wpRow } from "@/lib/reports";
import { date, FACILITY_TYPE_LABEL, PARTY_TYPE_LABEL, pct, SEGMENT_LABEL } from "@/lib/format";
import { BANK_FIELD_LABEL, showBankChange } from "@/lib/bank-amendment-text";
import { today } from "@/lib/today";
import { byLessor } from "@/lib/data/leasing";
import { listLeasing } from "@/lib/data/leasing-store";
import { listFacilities } from "@/app/(app)/bank-loans/cash/store";
import { loadAgreements } from "@/app/(app)/bank-loans/noncash-agreements/store";
import { agreementView, filterAgreements } from "@/lib/data/noncash";
import { NONCASH_TYPE_LABEL, type NonCashType } from "@/lib/noncash-input";
import { ACCOUNTS } from "@/lib/calc/accrual";
import { accrualLines, monthEndOf } from "@/lib/data/accrual";

/** Seluruh ekspor Excel: /api/export/<jenis>[/<id>]?<filter>. Permission diperiksa per jenis (AM-16). */
export async function GET(req: Request, ctx: { params: Promise<{ slug: string[] }> }) {
  const s = await getSession();
  if (!s?.role) return new NextResponse("Silakan login", { status: 401 });
  const [kind, id] = (await ctx.params).slug;
  const sp = Object.fromEntries(new URL(req.url).searchParams.entries());
  const need = (p: Permission) => { if (!can(s.role, p)) throw new Response("Tidak diizinkan", { status: 403 }); };
  const by = `${s.user.full_name} (${s.roleLabel})`;
  const stamp = today();

  try {
    switch (kind) {
      case "related-parties": {
        need("master.read");
        let q = db().from("related_party").select("*").eq("is_deleted", false);
        if (sp.type) q = q.eq("party_type", sp.type);
        if (sp.segment) q = q.eq("segment", sp.segment);
        const { data } = await q.order("party_name");
        const cols: XCol[] = [
          { header: "BP Number", key: "sap_party_number", width: 14 }, { header: "Nama", key: "party_name", width: 36 }, { header: "Singkatan", key: "short_name" },
          { header: "Segmen", key: "segment_l", width: 18 }, { header: "Tipe", key: "type_l" }, { header: "Kepemilikan (%)", key: "ownership_pct", type: "int" },
          { header: "NPWP", key: "tax_id", width: 22 }, { header: "Mata Uang", key: "currency_code" }, { header: "Email PIC", key: "emails", width: 36 }, { header: "Aktif", key: "active" },
        ];
        const rows = (data ?? []).map((r) => ({ ...r, segment_l: r.segment ? SEGMENT_LABEL[r.segment] : "", type_l: r.party_type ? PARTY_TYPE_LABEL[r.party_type] : "", emails: (r.pic_emails as string[]).join(", "), active: r.is_active ? "Ya" : "Tidak" }));
        return xlsxResponse(await buildXlsx({ title: "Master Related Party", columns: cols, rows, printedBy: by }), `related-party-${stamp}.xlsx`);
      }
      case "related-party-template": {
        need("master.write");
        const { data } = await db().from("related_party").select("sap_party_number, party_name, short_name, segment, party_type, ownership_pct, pic_emails").eq("is_deleted", false).order("party_name");
        const cols: XCol[] = [
          { header: "BP Number", key: "sap", width: 14 }, { header: "Nama (dari SAP — diabaikan)", key: "name", width: 36 }, { header: "Singkatan", key: "short" },
          { header: "Segmen", key: "seg", width: 20 }, { header: "Tipe", key: "typ", width: 14 }, { header: "Kepemilikan (%)", key: "own" }, { header: "Email PIC", key: "email", width: 40 },
        ];
        const rows = (data ?? []).map((r) => ({ sap: r.sap_party_number, name: r.party_name, short: r.short_name, seg: r.segment ?? "", typ: r.party_type ?? "", own: r.ownership_pct ?? "", email: (r.pic_emails as string[]).join(", ") }));
        return xlsxResponse(await buildXlsx({ title: "Template Lengkapi Related Party", subtitle: "Isi: Segmen = MINING_CONTRACTOR / COAL_TRADER · Tipe = SUBSIDIARY / ASSOCIATE · Kolom nama diabaikan (milik SAP)", columns: cols, rows, printedBy: by }), "template-related-party.xlsx");
      }
      case "reference-rates": {
        need("rate.read");
        let q = db().from("reference_rate").select(RATE_COLS).eq("is_deleted", false).eq("benchmark_type", sp.benchmark || "TERM_SOFR");
        if (sp.from) q = q.gte("rate_based_date", sp.from);
        if (sp.to) q = q.lte("rate_based_date", sp.to);
        const { data } = await q.order("rate_based_date", { ascending: false });
        const cols: XCol[] = [{ header: "Benchmark", key: "benchmark_type" }, { header: "Tanggal", key: "rate_based_date", type: "date" },
          { header: "1M", key: "tenor_1m", type: "rate" }, { header: "3M", key: "tenor_3m", type: "rate" }, { header: "6M", key: "tenor_6m", type: "rate" }, { header: "1Y", key: "tenor_1y", type: "rate" }, { header: "Sumber", key: "source_note", width: 40 }];
        return xlsxResponse(await buildXlsx({ title: `Reference Rate ${sp.benchmark || "TERM_SOFR"}`, filters: `${sp.from ?? ""} – ${sp.to ?? ""}`, columns: cols, rows: (data ?? []) as unknown as Record<string, unknown>[], printedBy: by }), `reference-rate-${stamp}.xlsx`);
      }
      case "configuration": {
        need("master.read");
        const { data } = await db().from("system_configuration").select("*").order("config_key").order("effective_from", { ascending: false });
        const cols: XCol[] = [{ header: "Kunci", key: "config_key", width: 30 }, { header: "Nilai", key: "config_value", width: 40 }, { header: "Tipe", key: "data_type" }, { header: "Kategori", key: "category" },
          { header: "Berlaku sejak", key: "effective_from", type: "date" }, { header: "Deskripsi", key: "description", width: 40 }, { header: "Alasan", key: "reason", width: 30 }];
        return xlsxResponse(await buildXlsx({ title: "Konfigurasi Sistem (seluruh versi)", columns: cols, rows: data ?? [], printedBy: by }), `konfigurasi-${stamp}.xlsx`);
      }
      case "facilities":
      case "summarize": {
        need("facility.read");
        let q = db().from("v_facility_position").select(FACILITY_COLS).neq("status", "CANCELLED");
        if (sp.status && sp.status !== "all") q = q.eq("status", sp.status); else if (kind === "summarize" && !sp.status) q = q.eq("status", "ACTIVE");
        if (sp.ccy) q = q.eq("currency_code", sp.ccy);
        if (sp.ftype) q = q.eq("facility_type", sp.ftype);
        if (sp.ptype) q = q.eq("party_type", sp.ptype);
        if (sp.segment) q = q.eq("segment", sp.segment);
        if (sp.party) q = q.eq("related_party_id", sp.party);
        if (sp.closable) q = q.eq("status", "ACTIVE").eq("outstanding_amount", 0).gt("total_drawn_amount", 0);
        if (sp.q) q = q.or(`party_name.ilike.%${sp.q}%,agreement_number.ilike.%${sp.q}%,short_name.ilike.%${sp.q}%`);
        const { data } = await q.order("agreement_number");
        const rows = ((data ?? []) as unknown as Facility[]).map((f) => ({ ...f, type_l: FACILITY_TYPE_LABEL[f.facility_type] }));
        const cols: XCol[] = [
          { header: "Related Party", key: "party_name", width: 32 }, { header: "BP Number", key: "sap_party_number", width: 13 }, { header: "Agreement", key: "agreement_number", width: 18 },
          { header: "Jenis", key: "type_l" }, { header: "Mata Uang", key: "currency_code" }, { header: "Plafon", key: "plafond_amount", type: "money", width: 20 },
          { header: "Outstanding", key: "outstanding_amount", type: "money", width: 20 }, { header: "Undrawn", key: "undrawn_amount", type: "money", width: 20 },
          { header: "Utilisasi", key: "utilization_pct", type: "pct" }, { header: "Margin", key: "margin_rate", type: "rate" }, { header: "Mulai", key: "start_date", type: "date" },
          { header: "Akhir", key: "end_date", type: "date" }, { header: "Amandemen", key: "current_amendment_no", type: "int" }, { header: "Status", key: "status" },
        ];
        return xlsxResponse(await buildXlsx({ title: kind === "summarize" ? "Summarize Intercoy Loan" : "Daftar Fasilitas Intercompany", columns: cols, rows, totals: ["plafond_amount", "outstanding_amount", "undrawn_amount"], totalsBy: "currency_code", printedBy: by, filters: JSON.stringify(sp) }), `${kind}-${stamp}.xlsx`);
      }
      case "bank-cash": {
        need("facility.read");
        const rows = filterAgreements(await listFacilities(stamp), sp)
          .sort((a, b) => a.bank.localeCompare(b.bank) || a.agreementNumber.localeCompare(b.agreementNumber))
          .map((f) => ({ ...f, type_l: FACILITY_TYPE_LABEL[f.facilityType], margin_l: Object.entries(f.margins).map(([t, m]) => `${t} ${pct(m, 4)}`).join(" · "),
            amendment_l: f.versions.map((v) => `${v.no}. ${v.changes.map((c) => `${BANK_FIELD_LABEL[c.field]} ${showBankChange(c.field, c.from)} → ${showBankChange(c.field, c.to)}`).join(", ")} (${date(v.effectiveFrom)})`).join("; ") }));
        const cols: XCol[] = [
          { header: "Bank", key: "bank", width: 28 }, { header: "No. Perjanjian", key: "agreementNumber", width: 20 }, { header: "Jenis", key: "type_l" }, { header: "Mata Uang", key: "currency" },
          { header: "Plafon", key: "plafond", type: "money", width: 20 }, { header: "Outstanding", key: "outstanding", type: "money", width: 20 }, { header: "Undrawn", key: "undrawn", type: "money", width: 20 },
          { header: "Utilisasi", key: "utilizationPct", type: "pct" }, { header: "Margin", key: "margin_l", width: 28 }, { header: "Mulai", key: "start", type: "date" }, { header: "Akhir", key: "end", type: "date" }, { header: "Status", key: "status" }, { header: "Amandemen", key: "amendment_l", width: 60 },
        ];
        return xlsxResponse(await buildXlsx({ title: "Daftar Bank Loan Cash", columns: cols, rows, totals: ["plafond", "outstanding", "undrawn"], totalsBy: "currency", printedBy: by, filters: JSON.stringify(sp) }), `bank-cash-${stamp}.xlsx`);
      }
      case "bank-noncash": {
        need("facility.read");
        const rows = filterAgreements((await loadAgreements()).map((r) => agreementView(r, stamp)), sp)
          .sort((a, b) => a.bank.localeCompare(b.bank) || a.agreementNumber.localeCompare(b.agreementNumber))
          .map((r) => ({ ...r, type_l: NONCASH_TYPE_LABEL[r.type as NonCashType] ?? r.type, active_plafond: r.status === "ACTIVE" && !r.ended ? r.plafond : null }));
        const cols: XCol[] = [
          { header: "Bank", key: "bank", width: 28 }, { header: "No. Perjanjian", key: "agreementNumber", width: 20 }, { header: "Jenis", key: "type_l" }, { header: "Mata Uang", key: "currency" },
          { header: "Plafon", key: "plafond", type: "money", width: 20 }, { header: "Plafon Aktif", key: "active_plafond", type: "money", width: 20 },
          { header: "Mulai", key: "start", type: "date" }, { header: "Akhir", key: "end", type: "date" }, { header: "Sisa Hari", key: "daysLeft", type: "int" }, { header: "Status", key: "status" },
        ];
        return xlsxResponse(await buildXlsx({ title: "Daftar Fasilitas Non-Cash", columns: cols, rows, totals: ["active_plafond"], totalsBy: "currency", printedBy: by, filters: JSON.stringify(sp) }), `bank-noncash-${stamp}.xlsx`);
      }
      case "leasing": {
        need("facility.read");
        const rows = filterAgreements(await listLeasing(stamp), sp).sort(byLessor);
        const cols: XCol[] = [
          { header: "Lembaga", key: "bank", width: 28 }, { header: "No. Kontrak", key: "agreementNumber", width: 20 }, { header: "Aset", key: "asset", width: 32 }, { header: "FA SAP", key: "fixedAsset" }, { header: "Mata Uang", key: "currency" },
          { header: "Pembiayaan", key: "financed", type: "money", width: 20 }, { header: "Sisa Pokok", key: "outstanding", type: "money", width: 20 },
          { header: "Cicilan Terdekat", key: "nextDue", type: "date" }, { header: "Nilai Cicilan", key: "nextAmount", type: "money", width: 20 }, { header: "Jatuh Tempo", key: "end", type: "date" },
          { header: "Tenor (bln)", key: "tenor", type: "int" }, { header: "Rate", key: "rate", type: "rate" }, { header: "Mulai", key: "start", type: "date" }, { header: "Status", key: "status" },
        ];
        return xlsxResponse(await buildXlsx({ title: "Daftar Fasilitas Leasing", columns: cols, rows, totals: ["financed", "outstanding"], totalsBy: "currency", printedBy: by, filters: JSON.stringify(sp) }), `leasing-${stamp}.xlsx`);
      }
      case "accrual": {
        need("facility.read");
        const month = /^20\d\d-(0[1-9]|1[0-2])$/.test(sp.month ?? "") ? sp.month : stamp.slice(0, 7);
        const { lines } = await accrualLines(monthEndOf(month));
        const rows = lines.map((l) => ({ ...l, type_l: ACCOUNTS[l.type].label, debit: ACCOUNTS[l.type].debit, credit: ACCOUNTS[l.type].credit }));
        const cols: XCol[] = [
          { header: "Jenis", key: "type_l", width: 20 }, { header: "Trading Partner", key: "partner" }, { header: "Nama", key: "partnerName", width: 28 }, { header: "Agreement", key: "agreement", width: 24 },
          { header: "Sejak", key: "from", type: "date" }, { header: "Sampai", key: "to", type: "date" }, { header: "Hari", key: "days", type: "int" }, { header: "Mata Uang", key: "currency" },
          { header: "Nilai Akrual", key: "amount", type: "money", width: 20 }, { header: "Akun Debit (PK 40)", key: "debit", width: 18 }, { header: "Akun Kredit (PK 50)", key: "credit", width: 18 },
        ];
        return xlsxResponse(await buildXlsx({ title: `Akrual Akhir Bulan ${month}`, columns: cols, rows, totals: ["amount"], totalsBy: "currency", printedBy: by }), `akrual-${month}.xlsx`);
      }
      case "working-paper": {
        need("transaction.read");
        const { data: f } = await db().from("v_facility_position").select(FACILITY_COLS).eq("id", id).single();
        const fac = f as unknown as Facility;
        const [trs, tx] = await Promise.all([listTranches(id), listTransactions(id)]);
        const labels = drawdownLabels(trs);
        const live = tx.filter((t) => t.status !== "REVERSED" && t.txn_type !== "REVERSAL");
        const rows = live.map((t) => wpRow({ ...t, drawdown_label: t.tranche_id ? labels.get(t.tranche_id) : undefined }));
        const trCols: XCol[] = [{ header: "Penarikan", key: "label", width: 28 }, { header: "Pencairan", key: "disbursement_date", type: "date" }, { header: "Drawdown", key: "drawdown_amount", type: "money", width: 18 },
          { header: "Dilunasi", key: "settled_principal", type: "money", width: 18 }, { header: "Outstanding", key: "outstanding_principal", type: "money", width: 18 }, { header: "Margin", key: "margin_rate", type: "rate" }, { header: "Status", key: "status" }];
        return xlsxResponse(await buildXlsx({
          title: `Working Paper ${fac.agreement_number} — ${fac.party_name}`,
          subtitle: `Plafon ${fac.currency_code} ${fac.plafond_amount} · Outstanding ${fac.outstanding_amount} · Undrawn ${fac.undrawn_amount}`,
          sheet: "Kertas Kerja", columns: wpColumns(), rows, totals: ["drawdown", "principal", "interest", "wht", "total"], printedBy: by,
          extraSheets: [{ name: "Penarikan", columns: trCols, rows: trs.map((t) => ({ ...t, label: labels.get(t.id) })) }],
        }), `working-paper-${fac.agreement_number}-${stamp}.xlsx`);
      }
      case "external-template": {
        need("facility.read");
        const cols: XCol[] = ["Lender", "Borrower", "Nomor Agreement", "Mata Uang", "Plafon", "Outstanding", "Tanggal Mulai", "Tanggal Akhir", "Margin (%)", "Tanggal Posisi"].map((h) => ({ header: h, key: h, width: 20 }));
        return xlsxResponse(await buildXlsx({ title: "Template Intercompany di Luar PAMA", subtitle: "Tanggal format YYYY-MM-DD · angka tanpa pemisah ribuan", columns: cols,
          rows: [{ Lender: "PT Tuah Turangga Agung", Borrower: "PT ABB", "Nomor Agreement": "TTA-ABB-2024-01", "Mata Uang": "USD", Plafon: "25000000", Outstanding: "8000000", "Tanggal Mulai": "2024-04-01", "Tanggal Akhir": "2027-03-31", "Margin (%)": "1.75", "Tanggal Posisi": stamp }],
          printedBy: by }), "template-intercompany-luar-pama.xlsx");
      }
      case "users": {
        need("audit.read");
        const [{ data: users }, { data: roles }] = await Promise.all([db().from("app_user").select("*").order("full_name"), db().from("app_user_role").select("user_id, role")]);
        const rows = (users ?? []).map((u) => ({ ...u, roles: (roles ?? []).filter((r) => r.user_id === u.id).map((r) => r.role).join(", "), active: u.is_active ? "Ya" : "Tidak" }));
        const cols: XCol[] = [{ header: "Nama", key: "full_name", width: 26 }, { header: "NIK", key: "nik" }, { header: "PamaFix ID", key: "pamafix_user_id" }, { header: "Email", key: "email", width: 30 },
          { header: "Jabatan", key: "position", width: 24 }, { header: "Grup", key: "group_name" }, { header: "Role Funding", key: "roles", width: 36 }, { header: "Aktif", key: "active" },
          { header: "Sinkron terakhir", key: "last_synced_at", width: 24 }, { header: "Login terakhir", key: "last_login_at", width: 24 }];
        return xlsxResponse(await buildXlsx({ title: "Review Hak Akses — User & Role Funding", subtitle: "Sumber: sinkronisasi PamaFix (baca-saja di LMS)", columns: cols, rows, printedBy: by }), `user-role-${stamp}.xlsx`);
      }
      case "report": {
        need("facility.read");
        const def = reportById(id);
        if (!def) return new NextResponse("Laporan tidak dikenal", { status: 404 });
        const res = await def.run(sp);
        return xlsxResponse(await buildXlsx({ title: `${def.id} — ${def.name}`, subtitle: res.note, columns: res.columns, rows: res.rows, totals: res.totals, printedBy: by, filters: JSON.stringify(sp) }), `${def.id}-${stamp}.xlsx`);
      }
      default:
        return new NextResponse("Jenis ekspor tidak dikenal", { status: 404 });
    }
  } catch (e) {
    if (e instanceof Response) return e;
    return new NextResponse(`Gagal membuat berkas: ${e instanceof Error ? e.message : e}`, { status: 500 });
  }
}
