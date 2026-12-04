import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ExcelJS from "exceljs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createFakeDb } from "@/lib/testing/fake-supabase";
import { configRows, holder } from "@/lib/testing/mocks";
import { createAmendment } from "@/app/(app)/intercompany/actions";
import { AmendmentForm } from "@/app/(app)/intercompany/facilities/[id]/amendments/new/amendment-form";
import { GET as exportGet } from "@/app/api/export/[...slug]/route";
import FacilitiesPage from "@/app/(app)/intercompany/facilities/page";
import FacilityPage from "@/app/(app)/intercompany/facilities/[id]/page";

const perms = vi.hoisted(() => ({ denied: new Set<string>(), role: "TREASURY_ADMIN" }));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", async () => (await import("@/lib/testing/mocks")).supabaseMock);
vi.mock("@/lib/today", () => ({ today: () => "2026-09-24" }));
vi.mock("@/lib/session", () => {
  const session = () => ({ user: { id: "u1", full_name: "Penguji" }, role: perms.role, roleLabel: "Penguji" });
  return {
    requirePermission: async () => session(),
    pageGuard: async () => session(),
    getSession: async () => session(),
    hasPerm: (_s: unknown, p: string) => !perms.denied.has(p),
  };
});
vi.mock("@/components/audit-timeline", () => ({ AuditTimeline: () => "JEJAK-AUDIT" }));
vi.mock("@/components/approval-timeline", () => ({ ApprovalTimeline: () => "LOG-PERSETUJUAN" }));
vi.mock("next/navigation", async () => ({
  ...(await import("@/lib/testing/mocks")).navigationMock,
  notFound: () => { throw new Error("NOT_FOUND"); },
  useRouter: () => ({}), usePathname: () => "/", useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/app/(app)/intercompany/subsidiary-loans/store", () => ({
  loadSubsidiaryRows: async () => [{
    id: "x1", lender_name: "PT Luar", borrower_name: "PT Lain", currency_code: "USD",
    plafond_amount: "1000000", outstanding_amount: "400000", maturity_date: "2027-01-31",
  }],
}));

const base = {
  status: "ACTIVE", facility_type: "REVOLVING", currency_code: "USD", start_date: "2024-01-01", end_date: "2028-01-01",
  initial_end_date: "2027-01-01", initial_plafond_amount: "9000000", initial_margin_rate: "0.01", benchmark_type: "TERM_SOFR",
  margin_rate: "0.012", interest_period_months: 3, day_count_basis: "ACT/360", plafond_amount: "10000000",
  outstanding_amount: "3000000", undrawn_amount: "7000000", total_drawn_amount: "3000000", utilization_pct: "30",
  open_tranches: 2, current_amendment_no: 0, days_to_expiry: 464, next_due_date: null, notes: null,
  created_at: "2024-01-01T02:00:00Z", created_by: "u1", segment: "COAL_TRADER", party_type: "SUBSIDIARY", is_deleted: false,
};

const FACILITIES = [
  { ...base, id: "f1", agreement_number: "AGR-001", related_party_id: "p1", party_name: "PT Alfa", short_name: "ALFA", sap_party_number: "0000100001", current_amendment_no: 2 },
  { ...base, id: "f2", agreement_number: "AGR-002", related_party_id: "p1", party_name: "PT Alfa", short_name: "ALFA", sap_party_number: "0000100001", currency_code: "IDR", plafond_amount: "5000000000", outstanding_amount: "0", undrawn_amount: "5000000000", status: "DRAFT" },
  { ...base, id: "f3", agreement_number: "AGR-003", related_party_id: "p2", party_name: "PT Beta", short_name: "BETA", sap_party_number: "0000100002", plafond_amount: "2000000", outstanding_amount: "500000", undrawn_amount: "1500000" },
  { ...base, id: "f4", agreement_number: "AGR-004", related_party_id: "p2", party_name: "PT Beta", short_name: "BETA", sap_party_number: "0000100002", status: "CANCELLED" },
];

const draw = (id: string, no: number, extra: Record<string, unknown> = {}) => ({
  id, facility_id: "f1", tranche_no: no, disbursement_date: "2026-01-12", drawdown_amount: "2000000", outstanding_principal: "1500000",
  settled_principal: "500000", margin_rate: "0.012", benchmark_type: "TERM_SOFR", amendment_no: 0, status: "OPEN",
  last_period_transaction_id: "tx1", last_period_start: "2026-04-12", last_period_end: "2026-07-12", last_period_status: "POSTED", ...extra,
});

const TRANCHES = [
  draw("t1", 1),
  draw("t2", 2, { outstanding_principal: "900000", last_period_end: "2026-11-12" }),
  draw("t3", 3, { disbursement_date: "2026-03-05", status: "CLOSED", outstanding_principal: "0" }),
];

const file = (id: string, entityId: string, category: string, name: string, extra: Record<string, unknown> = {}) => ({
  id, entity_type: "FACILITY", entity_id: entityId, category, file_name: name, file_size: 10, storage_path: `p/${name}`,
  uploaded_at: "2024-02-01T00:00:00Z", uploaded_by: "u1", is_locked: true, is_deleted: false, ...extra,
});

const TXN = {
  id: "tx1", facility_id: "f1", tranche_id: "t1", line_no: 1, txn_type: "DRAWDOWN", is_period_row: true, status: "POSTED", is_deleted: false,
  disbursement_date: "2026-01-12", due_date: "2026-04-12", days: 90, currency_code: "USD", source_flag: "MANUAL", interest_base_mode: "DRAWDOWN_AMOUNT",
  drawdown_amount: "2000000", settlement_principal: "0", interest_amount: "10", wht_amount: "-1.5", total_settlement: "8.5",
  interest_base_amount: "2000000", benchmark_rate: "0.05", margin_rate: "0.012", effective_rate: "0.062", rate_tenor: "3M",
  rate_based_date: "2026-01-08", calc_trace: [], remarks: null,
};

function seed(extra: Record<string, Record<string, unknown>[]> = {}) {
  holder.db = createFakeDb({
    system_configuration: [...configRows, { config_key: "AD_PAMA_POPUP_TEXT", config_value: "Kebijakan", effective_from: "2000-01-01" }],
    v_facility_position: FACILITIES,
    loan_facility: FACILITIES.map((f) => ({ ...f })),
    v_tranche_position: TRANCHES,
    loan_tranche: TRANCHES,
    loan_transaction: [{ ...TXN }],
    related_party: [{ id: "p1", short_name: "ALFA", party_name: "PT Alfa", is_deleted: false }, { id: "p2", short_name: "BETA", party_name: "PT Beta", is_deleted: false }],
    app_user: [{ id: "u1", full_name: "Rina Penguji" }],
    facility_amendment: [
      { id: "a1", facility_id: "f1", amendment_no: 1, amendment_type: "MARGIN_RATE", amendment_date: "2025-02-01", effective_from: "2025-02-01", old_margin_rate: "0.01", new_margin_rate: "0.011", narrative: "naik margin", created_at: "2025-02-01T00:00:00Z", created_by: "u1" },
      { id: "a2", facility_id: "f1", amendment_no: 2, amendment_type: "AMOUNT", amendment_date: "2025-08-01", effective_from: "2025-08-01", old_plafond_amount: "9000000", new_plafond_amount: "10000000", narrative: "tambah plafon", created_at: "2025-08-01T00:00:00Z", created_by: "u1" },
    ],
    facility_approval: [
      { id: "g1", facility_id: "f1", amendment_id: null, gate_type: "BORROWING", is_fulfilled: true, fulfilled_at: "2024-01-02T00:00:00Z", fulfilled_by: "u1" },
      { id: "g2", facility_id: "f1", amendment_id: null, gate_type: "BOC", is_fulfilled: true, fulfilled_at: "2024-01-03T00:00:00Z", fulfilled_by: "u1" },
    ],
    approval_log: [
      { id: "l1", entity_type: "FACILITY", entity_id: "f1", action: "ACTIVATE", actor_name: "Hendra Penguji", created_at: "2024-01-04T00:00:00Z" },
    ],
    attachment: [
      file("d1", "f1", "AGREEMENT", "perjanjian.pdf"),
      file("d2", "f1", "BORROWING_APPROVAL", "borrowing.pdf"),
      file("d3", "f1", "BOC_APPROVAL", "boc.pdf"),
      file("d4", "a1", "AMENDMENT", "addendum-1.pdf", { entity_type: "AMENDMENT" }),
      file("d5", "a2", "BOC_APPROVAL", "boc-amandemen-2.pdf", { entity_type: "AMENDMENT" }),
      file("d6", "f1", "SUPPORTING", "pendukung.pdf", { is_locked: false }),
      file("d7", "tx1", "SUPPORTING", "bukti-transfer.pdf", { entity_type: "TRANSACTION", is_locked: false }),
      file("d8", "f1", "AGREEMENT", "sudah-dihapus.pdf", { is_deleted: true }),
    ],
    reference_rate: [{ benchmark_type: "TERM_SOFR", rate_based_date: "2026-07-09", tenor_3m: "0.05", is_deleted: false }],
    ...extra,
  });
}

beforeEach(() => {
  perms.denied.clear();
  perms.role = "TREASURY_ADMIN";
  seed();
});

const list = async (sp: Record<string, string> = {}) => renderToStaticMarkup(await FacilitiesPage({ searchParams: Promise.resolve(sp) }));
const detail = async (id = "f1", sp: Record<string, string> = {}) =>
  renderToStaticMarkup(await FacilityPage({ params: Promise.resolve({ id }), searchParams: Promise.resolve(sp) }));
const text = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
const between = (value: string, from: string, to?: string) => {
  const start = value.indexOf(from);
  expect(start, from).toBeGreaterThanOrEqual(0);
  const end = to ? value.indexOf(to, start + from.length) : -1;
  return value.slice(start, end < 0 ? undefined : end);
};

const cellsOf = (row: string) => [...row.matchAll(/<t[hd][^>]*?(?:colSpan="(\d+)")?[^>]*>([^]*?)<\/t[hd]>/gi)].map((m) => text(m[2]).trim());
const widthOf = (row: string) => [...row.matchAll(/<t[hd]\b([^>]*)>/g)].reduce((a, m) => a + Number(/colspan="(\d+)"/i.exec(m[1])?.[1] ?? 1), 0);
const rowWith = (html: string, needle: string) => [...html.matchAll(/<tr[^]*?<\/tr>/g)].map((m) => m[0]).find((r) => r.includes(needle))!;
const pdf = (name: string) => new File([new TextEncoder().encode("%PDF-1.4 uji")], name, { type: "application/pdf" });

describe("AC-1 kolom daftar Fasilitas", () => {
  const widths = (html: string) => [...html.matchAll(/<tr[^]*?<\/tr>/g)].map((m) => widthOf(m[0]));

  it("tujuh kolom", async () => {
    const head = between(await list(), "<thead", "</thead>");
    expect(cellsOf(head)).toEqual(["No. Agreement", "Jenis", "Plafon", "Outstanding", "Undrawn", "Jatuh Tempo", "Status"]);
  });

  it("tiap baris selebar tujuh kolom dan nilainya di tempatnya", async () => {
    const html = await list();
    expect(cellsOf(rowWith(html, 'href="/intercompany/facilities/f1"'))).toEqual(["AGR-001", "Revolving", "USD 10.000.000,00", "3.000.000,00", "7.000.000,00", "01 Jan 2028", "Aktif"]);
    expect(html).toContain("Amandemen 1");
    expect(html).toContain("Amandemen 2");
    expect(new Set(widths(html))).toEqual(new Set([7]));
    expect(html).not.toMatch(/Term SOFR/);
  });

  it("total perusahaan dan total keseluruhan berada di kolom nilai", async () => {
    const html = await list();
    expect(cellsOf(rowWith(html, "PT Beta"))[2]).toBe("USD 2.000.000,00");
    expect(cellsOf(rowWith(html, "TOTAL USD"))).toEqual(["TOTAL USD", "USD 12.000.000,00", "3.500.000,00", "8.500.000,00", ""]);
    expect(cellsOf(rowWith(html, "TOTAL IDR"))[1]).toBe("IDR 5.000.000.000,00");
  });
});

const plain = (value: string) => value.replace(/ +/g, " ").trim();

describe("AC-2 baris agreement", () => {
  const cells = async (over: Record<string, unknown>) => {
    seed({ v_facility_position: [{ ...FACILITIES[0], ...over }] });
    return cellsOf(rowWith(await list(), 'href="/intercompany/facilities/f1"')).map(plain);
  };

  it.each([
    [{ status: "DRAFT" }, "Draft"],
    [{ status: "CLOSED" }, "Ditutup"],
    [{ status: "EXPIRED", days_to_expiry: -5 }, "Kadaluarsa"],
    [{ days_to_expiry: -1 }, "Aktif Kadaluarsa"],
    [{ days_to_expiry: 0 }, "Aktif Jatuh tempo 0 hari"],
    [{ days_to_expiry: 89 }, "Aktif Jatuh tempo 89 hari"],
    [{ days_to_expiry: 90 }, "Aktif"],
  ])("%j berstatus %s dan sel pertama hanya nomor", async (over, expected) => {
    const row = await cells(over);
    expect(row[0]).toBe("AGR-001");
    expect(row[6]).toBe(expected);
  });

  it("agreement dibatalkan berstatus Dibatalkan saat difilter, tanpa ikut tanggal terdekat", async () => {
    const html = await list({ status: "CANCELLED" });
    expect(plain(cellsOf(rowWith(html, 'href="/intercompany/facilities/f4"'))[6])).toBe("Dibatalkan");
    const company = cellsOf(rowWith(html, "PT Beta")).map(plain);
    expect([company[5], company[6]]).toEqual(["—", "1 Dibatalkan"]);
    expect(plain(cellsOf(rowWith(await list(), "PT Beta"))[6])).toBe("1 Aktif");
  });

  it("memuat jenis dan tanggal akhir agreement itu sendiri", async () => {
    const row = await cells({ facility_type: "TERM_LOAN", end_date: "2027-03-15" });
    expect([row[1], row[5]]).toEqual(["Term Loan", "15 Mar 2027"]);
  });
});

describe("AC-3 ringkasan baris perusahaan", () => {
  const alfa = async (rows: Record<string, unknown>[]) => {
    seed({ v_facility_position: rows });
    const found = cellsOf(rowWith(await list(), "PT Alfa")).map(plain);
    return [found[1], found[5], found[6]];
  };
  const agreement = (id: string, over: Record<string, unknown>) => ({ ...FACILITIES[0], id, agreement_number: `AGR-${id}`, ...over });

  it("jenis sekali saja, tanggal terdekat dari Aktif dan Kadaluarsa, jumlah per status", async () => {
    expect(await alfa([
      agreement("a", { end_date: "2028-01-01" }),
      agreement("b", { facility_type: "TERM_LOAN", status: "EXPIRED", end_date: "2026-05-01" }),
      agreement("c", { status: "DRAFT", end_date: "2025-01-01" }),
      agreement("d", { status: "CLOSED", end_date: "2024-06-01" }),
      agreement("e", { end_date: "2027-01-01" }),
    ])).toEqual(["Revolving, Term Loan", "01 Mei 2026", "2 Aktif · 1 Kadaluarsa · 1 Draft · 1 Ditutup"]);
  });

  it("hanya draft: tanpa tanggal terdekat", async () => {
    expect(await alfa([agreement("a", { status: "DRAFT" })])).toEqual(["Revolving", "—", "1 Draft"]);
  });
});

describe("AC-3 hanya pinjaman dari PAMA", () => {
  it.each(["TREASURY_ADMIN", "TREASURY_MANAGER", "AUDITOR", "SYSTEM_ADMIN", "PIC_INVOICE"])("%s tidak melihat pinjaman antar anak", async (role) => {
    perms.role = role;
    expect(await list()).not.toMatch(/PT Luar|Di luar PAMA/);
    expect(await list({ q: "Luar" })).toContain("Belum ada fasilitas");
  });

  it("alamat lama ext=0 tetap terbuka", async () => {
    expect(await list({ ext: "0" })).toContain("AGR-001");
  });
});

describe("AC-4 judul kolom menempel", () => {
  it("judul menempel di layar lebar, tidak di cetakan, dan pembungkus tidak memotong", async () => {
    const html = await list();
    const heads = [...between(html, "<thead", "</thead>").matchAll(/<th\b[^>]*>/g)].map((m) => m[0]);
    expect(heads).toHaveLength(7);
    for (const head of heads) {
      expect(head).toContain("xl:sticky xl:top-[88px] xl:z-10");
      expect(head).not.toMatch(/[" ](sticky|top-\[88px\])[" ]/);
      expect(head).toContain("print:static");
    }
    expect(html).toContain("xl:overflow-visible");
  });
});

describe("filter daftar Fasilitas", () => {
  it("hanya pencarian, Status, dan Mata uang", async () => {
    const html = await list();
    expect(html).toContain("Cari perusahaan atau nomor agreement");
    const filters = between(html, "no-print", "<table");
    expect(filters.match(/<select/g)).toHaveLength(2);
    expect(text(filters)).toMatch(/Status[^]*Mata uang/);
    expect(text(filters)).not.toMatch(/Perusahaan|Tipe|Segmen|Jenis|Non-PAMA/);
  });

  it.each([["party=p2", ["AGR-003"]], ["ftype=TERM_LOAN", []], ["ptype=ASSOCIATE", []]])("alamat lama %s tetap menyaring layar", async (query, expected) => {
    const html = await list(Object.fromEntries(new URLSearchParams(query as string)));
    expect([...new Set(html.match(/AGR-\d{3}/g) ?? [])]).toEqual(expected);
  });

  it("kolom Excel tidak berubah", async () => {
    const res = await exportGet(new Request("http://x/api/export/facilities?party=p2"), { params: Promise.resolve({ slug: ["facilities"] }) } as never);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await res.arrayBuffer());
    expect((wb.worksheets[0].getRow(6).values as unknown[]).slice(1)).toEqual(["Related Party", "BP Number", "Agreement", "Jenis", "Mata Uang", "Plafon", "Outstanding", "Undrawn", "Utilisasi", "Margin", "Mulai", "Akhir", "Amandemen", "Status"]);
  });
});

describe("AC-3 detail agreement", () => {
  const info = async () => between(await detail("f1", { tab: "riwayat" }), "Informasi Fasilitas", "Rincian Amandemen");

  it("tiga kartu tanpa Utilisasi dan peringatan belum diposting ada di Outstanding", async () => {
    seed({ loan_transaction: [{ ...TXN }, { ...TXN, id: "tx2", line_no: 2, status: "DRAFT" }] });
    const cards = text(between(await detail(), "Plafon", "Info &amp; Riwayat"));
    expect(cards).not.toContain("Utilisasi");
    expect(between(cards, "Outstanding", "Undrawn")).toContain("1 transaksi belum diposting");
  });

  it("tanpa transaksi tertunda tidak ada peringatan", async () => {
    expect(text(await detail())).not.toContain("belum diposting (tidak dihitung)");
  });

  it("informasi hanya isian yang dipilih, margin awal tetap terlihat", async () => {
    const shown = text(await info());
    for (const label of ["Jenis :", "Benchmark + Margin :", "Periode bunga :", "Periode fasilitas :", "Jatuh tempo terdekat :"]) expect(shown).toContain(label);
    for (const label of ["Related Party :", "BP Number :", "Sisa umur :", "Amandemen ke- :", "Total penarikan :", "Dibuat :", "Catatan :"]) expect(shown).not.toContain(label);
    expect(shown).toMatch(/Term SOFR \+ 1,2% \(awal 1,00%\)/);
    expect((await info()).match(/ :<\/div>|<!-- --> :/g)?.length).toBe(5);
  });

  it("catatan tampil bila ada", async () => {
    seed({ v_facility_position: [{ ...FACILITIES[0], notes: "perlu dicek" }] });
    expect(text(await info())).toContain("Catatan : perlu dicek");
  });
});

describe("AC-4 amandemen", () => {
  it("tabel tiga kolom, jenis Lain-lain menampilkan narasinya", async () => {
    holder.db!.tables.facility_amendment.push({ id: "a3", facility_id: "f1", amendment_no: 3, amendment_type: "OTHER", amendment_date: "2025-09-01", effective_from: "2025-10-01", narrative: "ganti rekening", created_at: "2025-09-01T00:00:00Z", created_by: "u1" });
    const table = between(await detail("f1", { tab: "riwayat" }), "Rincian Amandemen", "</table>");
    expect(cellsOf(between(table, "<thead", "</thead>"))).toEqual(["Ke-", "Tanggal", "Perubahan"]);
    expect(cellsOf(rowWith(table, "ganti rekening"))).toEqual(["3", "01 Sep 2025", "ganti rekening"]);
    expect(text(table)).toMatch(/Margin 1,00% → 1,1%/);
    expect(text(table)).not.toContain("naik margin");
  });

  it("form tanpa narasi untuk jenis selain Lain-lain, Berlaku sejak tetap", () => {
    const html = renderToStaticMarkup(createElement(AmendmentForm, {
      facility: { id: "f1", ccy: "USD", plafond: "10000000", outstanding: "0", end: "2028-01-01", margin: "0.012", benchmark: "TERM_SOFR", status: "ACTIVE" },
      policyText: "x", todayIso: "2026-09-24",
    }));
    expect(html).not.toContain('name="narrative"');
    expect(html).toContain('name="effective_from"');
  });

  const send = (values: Record<string, string>) => {
    seed({ facility_amendment: [], facility_approval: [], attachment: [] });
    const fd = new FormData();
    Object.entries({ facilityId: "f1", amendment_date: "2026-01-01", ...values }).forEach(([k, v]) => fd.set(k, v));
    fd.set("file_amendment", pdf("amd.pdf"));
    return createAmendment(undefined, fd);
  };

  it("jenis lain tersimpan tanpa narasi dengan tanggal berlaku yang diisi", async () => {
    await expect(send({ amendment_type: "MARGIN_RATE", new_margin_pct: "1.5", effective_from: "2026-02-01" })).rejects.toThrow(/REDIRECT/);
    expect(holder.db!.tables.facility_amendment[0]).toMatchObject({ narrative: null, effective_from: "2026-02-01", amendment_date: "2026-01-01" });
  });

  it("Lain-lain tanpa narasi ditolak", async () => {
    const result = await send({ amendment_type: "OTHER", effective_from: "2026-01-01" });
    expect(result?.error).toContain("wajib berisi narasi");
    expect(holder.db!.tables.facility_amendment).toHaveLength(0);
  });
});
