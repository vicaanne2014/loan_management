import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ExcelJS from "exceljs";
import ts from "typescript";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createFakeDb } from "@/lib/testing/fake-supabase";
import { configRows, holder } from "@/lib/testing/mocks";
import { menuFor, ROLES } from "@/lib/rbac";
import { drawdownLabels } from "@/lib/drawdown-label";
import { createAmendment, reverseTxn, rolloverAction } from "@/app/(app)/intercompany/actions";
import { drawdownLabelsFor, previewTransaction } from "@/lib/data/txn";
import AuditLogPage from "@/app/(app)/admin/audit-log/page";
import { rolloverTranche, runJob } from "@/lib/jobs";
import { sendManualReminder } from "@/app/(app)/monitoring/actions";
import { dashboardData } from "@/lib/data/dashboard";
import { reportById } from "@/lib/reports";
import { GET as exportGet } from "@/app/api/export/[...slug]/route";
import SummarizePage from "@/app/(app)/intercompany/summarize/page";
import FacilitiesPage from "@/app/(app)/intercompany/facilities/page";
import FacilityPage from "@/app/(app)/intercompany/facilities/[id]/page";
import DueDatesPage from "@/app/(app)/monitoring/due-dates/page";
import { TxnForm } from "@/app/(app)/intercompany/facilities/[id]/transactions/new/txn-form";
import TxnDetailPage from "@/app/(app)/intercompany/facilities/[id]/transactions/[txnId]/page";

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

describe("AC-1 satu menu Fasilitas", () => {
  it.each(ROLES)("%s tidak punya Ringkasan Fasilitas", (role) => {
    const items = menuFor(role).find((g) => g.key === "intercompany")!.items!;
    expect(items.map((i) => i.label)).not.toContain("Ringkasan Fasilitas");
    expect(items.map((i) => i.href)).toContain("/intercompany/facilities");
    expect(items.map((i) => i.href)).not.toContain("/intercompany/summarize");
  });

  it("alamat lama diarahkan dengan filter yang sama", async () => {
    await expect(SummarizePage({ searchParams: Promise.resolve({ ccy: "USD", q: "alfa" }) })).rejects.toThrow("REDIRECT /intercompany/facilities?ccy=USD&q=alfa");
    await expect(SummarizePage({ searchParams: Promise.resolve({}) })).rejects.toThrow(/REDIRECT \/intercompany\/facilities$/);
    await expect(SummarizePage({ searchParams: Promise.resolve({ status: "all", sort: "party" }) })).rejects.toThrow(/REDIRECT \/intercompany\/facilities$/);
  });

  it("dashboard menaut ke layar baru", () => {
    const source = readFileSync("src/app/(app)/dashboard/page.tsx", "utf8");
    expect(source).not.toContain("/intercompany/summarize");
    expect(source).not.toMatch(/href="\/intercompany\/facilities"/);
    expect(source).toContain('href="/intercompany/facilities?status=ACTIVE"');
  });
});

describe("AC-2 daftar per perusahaan", () => {
  it("satu kelompok per perusahaan, tertutup, dengan total per mata uang yang tidak dijumlahkan", async () => {
    const html = await list();
    expect(html.match(/aria-expanded="false"/g)).toHaveLength(3);
    const alfa = text(between(html, "PT Alfa", "AGR-001"));
    expect(alfa).toContain("2 agreement");
    expect(alfa).toContain("USD 10.000.000,00");
    expect(alfa).toContain("IDR 5.000.000.000,00");
    expect(alfa).not.toContain("5.010.000.000");
    const alfaRows = between(html, "PT Alfa", "PT Beta");
    expect(alfaRows).toContain("AGR-001");
    expect(alfaRows).toContain("AGR-002");
    expect(alfaRows).not.toContain("AGR-003");
    expect(html).not.toContain("AGR-004");
    expect(text(between(html, "<tfoot"))).toContain("TOTAL USD");
    expect(text(between(html, "<tfoot"))).toContain("13.000.000,00");
  });

  it("amandemen tampil di bawah agreement-nya, berurutan", async () => {
    const rows = between(await list(), "AGR-001", "AGR-002");
    expect(rows.indexOf("Amandemen 1")).toBeGreaterThan(0);
    expect(rows.indexOf("Amandemen 2")).toBeGreaterThan(rows.indexOf("Amandemen 1"));
  });

  it("baris agreement membuka halaman agreement dan kelompok tertutup tetap ikut tercetak", async () => {
    const html = await list();
    expect(html).toContain('href="/intercompany/facilities/f1"');
    expect(html).toContain("hidden print:table-row-group");
  });

  it("pencarian atau filter perusahaan langsung membuka kelompok", async () => {
    expect(await list({ party: "p2" })).toContain('aria-expanded="true"');
    expect(await list({ q: "Alfa" })).not.toContain('aria-expanded="false"');
  });

  it("filter segmen dan tipe menyaring agreement dan menyembunyikan baris luar PAMA", async () => {
    const html = await list({ segment: "MINING_CONTRACTOR" });
    expect(html).not.toContain("AGR-001");
    expect(html).not.toContain("PT Luar");
  });

  it("baris di luar PAMA tampil dan masuk total, kecuali filter perusahaan atau pilihan tidak termasuk", async () => {
    expect(await list()).toContain("PT Luar");
    expect(await list({ party: "p1" })).not.toContain("PT Luar");
    expect(await list({ ext: "0" })).not.toContain("PT Luar");
    expect(text(between(await list({ ext: "0" }), "<tfoot"))).toContain("12.000.000,00");
  });

  it("role tanpa akses rekap tidak melihat baris di luar PAMA", async () => {
    perms.role = "PIC_INVOICE";
    expect(await list()).not.toContain("PT Luar");
  });

  it("tombol mengikuti izin", async () => {
    expect(await list()).toContain("Fasilitas Baru");
    perms.denied = new Set(["facility.write", "transaction.write"]);
    const html = await list();
    expect(html).not.toContain("Fasilitas Baru");
    expect(html).not.toContain("Sync SAP Clearing");
    expect(html).toContain("PDF");
  });

  it("unduhan Excel mengikuti filter perusahaan, segmen, dan pencarian", async () => {
    const agreements = async (query: string) => {
      const res = await exportGet(new Request(`http://x/api/export/facilities?${query}`), { params: Promise.resolve({ slug: ["facilities"] }) } as never);
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(await res.arrayBuffer());
      const values: string[] = [];
      wb.worksheets[0].eachRow((r) => (r.values as unknown[]).forEach((v) => typeof v === "string" && /^AGR-/.test(v) && values.push(v)));
      return values;
    };
    expect(await agreements("party=p2")).toEqual(["AGR-003"]);
    expect(await agreements("q=Alfa")).toEqual(["AGR-001", "AGR-002"]);
    expect(await agreements("segment=MINING_CONTRACTOR")).toEqual([]);
    expect(await agreements("")).toEqual(["AGR-001", "AGR-002", "AGR-003"]);
  });
});

describe("AC-2 Excel sama dengan layar", () => {
  const sheet = async (query: string) => {
    const res = await exportGet(new Request(`http://x/api/export/facilities?${query}`), { params: Promise.resolve({ slug: ["facilities"] }) } as never);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await res.arrayBuffer());
    const ws = wb.worksheets[0];
    const rows: unknown[][] = [];
    for (let r = 7; r <= ws.rowCount; r++) rows.push(Array.from({ length: 8 }, (_, i) => ws.getRow(r).getCell(i + 1).value));
    return rows;
  };
  const totals = (rows: unknown[][]) => rows.filter((r) => String(r[0]).startsWith("TOTAL"));

  it("baris di luar PAMA ikut dan total dipisah per mata uang", async () => {
    const rows = await sheet("");
    expect(rows.map((r) => r[0])).toEqual(["PT Alfa", "PT Alfa", "PT Beta", "PT Luar → PT Lain", "TOTAL USD", "TOTAL IDR"]);
    expect(rows[3].slice(3, 8)).toEqual(["Di luar PAMA", "USD", 1000000, 400000, 600000]);
    expect(totals(rows).map((r) => r[5])).toEqual([{ formula: 'SUMIF(E7:E10,"USD",F7:F10)' }, { formula: 'SUMIF(E7:E10,"IDR",F7:F10)' }]);
    expect(totals(rows).map((r) => r[7])).toEqual([{ formula: 'SUMIF(E7:E10,"USD",H7:H10)' }, { formula: 'SUMIF(E7:E10,"IDR",H7:H10)' }]);
  });

  it.each(["ext=0", "party=p1", "ptype=SUBSIDIARY", "segment=COAL_TRADER", "ftype=REVOLVING", "closable=1", "ccy=IDR"])("%s tanpa baris di luar PAMA, sama dengan layar", async (query) => {
    expect((await sheet(query)).map((r) => r[0])).not.toContain("PT Luar → PT Lain");
    expect(await list(Object.fromEntries(new URLSearchParams(query)))).not.toContain("PT Luar");
  });

  it("role tanpa akses rekap tidak mendapat baris di luar PAMA di Excel", async () => {
    perms.role = "PIC_INVOICE";
    expect((await sheet("")).map((r) => r[0])).not.toContain("PT Luar → PT Lain");
  });

  it("hanya baris luar PAMA yang cocok tetap diunduh dengan totalnya", async () => {
    const rows = await sheet("q=Luar");
    expect(rows.map((r) => r[0])).toEqual(["PT Luar → PT Lain", "TOTAL USD"]);
  });
});

describe("AC-5 lebih dari 1000 penarikan", () => {
  const many = () => [
    ...Array.from({ length: 1100 }, (_, i) => draw(`old${String(i).padStart(4, "0")}`, i + 10, { facility_id: "f3", status: "CLOSED" })),
    ...TRANCHES.map((t, i) => ({ ...t, id: `z${i + 1}` })),
  ];

  it("semua penarikan tetap berlabel dan bernomor benar", async () => {
    seed({ v_tranche_position: many() });
    const labels = await drawdownLabelsFor(["f3", "f1"]);
    expect(labels.size).toBe(1103);
    expect(labels.get("z2")).toBe("Penarikan 12 Jan 2026 (2)");
    expect(labels.get("old1099")).toBe("Penarikan 12 Jan 2026 (1100)");
  });

  it("layar jatuh tempo dan dashboard tidak kehilangan penarikan terbuka", async () => {
    seed({ v_tranche_position: many() });
    const html = renderToStaticMarkup(await DueDatesPage({ searchParams: Promise.resolve({ tab: "all" }) }));
    expect(html).toContain("AGR-001 · Penarikan 12 Jan 2026 (2)");
  });
});

describe("AC-5 jejak audit admin", () => {
  it("tidak menampilkan nama kolom tranche", async () => {
    const row = { entity_type: "loan_transaction", entity_id: "tx1", actor_name: "Rina", created_at: "2026-01-01T00:00:00Z" };
    seed({ audit_log: [
      { ...row, id: 1, action: "INSERT", changes: { tranche_id: "t1", line_no: 1 } },
      { ...row, id: 2, action: "UPDATE", changes: { tranche_id: { old: null, new: "t1" }, status: { old: "DRAFT", new: "POSTED" } } },
    ] });
    const html = renderToStaticMarkup(await AuditLogPage({ searchParams: Promise.resolve({}) }));
    expect(html).toContain("line_no");
    expect(html).toContain("status");
    expect(html).not.toMatch(/tranche/i);
  });
});

describe("AC-3 tiga tab", () => {
  const active = (html: string) => /bg-white font-medium text-pama-blue[^>]*>([^<]+)/.exec(html)?.[1];

  it("hanya Kertas Kerja, Info & Riwayat, dan Persetujuan; kertas kerja dibuka pertama", async () => {
    const html = await detail();
    const tabs = [...html.matchAll(/href="\/intercompany\/facilities\/f1\?tab=([a-z-]+)"/g)].map((m) => m[1]);
    expect([...new Set(tabs)]).toEqual(["kertas-kerja", "riwayat", "persetujuan"]);
    expect(active(html)).toContain("Kertas Kerja");
  });

  it("draft membuka Persetujuan", async () => {
    const html = await detail("f2");
    expect(active(html)).toContain("Persetujuan");
    expect(html).toContain("Gate Persetujuan");
  });

  it.each(["ringkasan", "amandemen", "audit", "dokumen", "riwayat"])("nilai tab %s membuka Info & Riwayat", async (tab) => {
    const html = await detail("f1", { tab });
    expect(active(html)).toContain("Info");
    expect(html).toContain("Informasi Fasilitas");
    expect(html).toContain("JEJAK-AUDIT");
  });

  it.each(["tranche", "apa-saja"])("nilai tab %s membuka Kertas Kerja", async (tab) => {
    expect(active(await detail("f1", { tab }))).toContain("Kertas Kerja");
  });
});

describe("AC-4 rollover dari kertas kerja", () => {
  it("memperingatkan hanya penarikan yang periodenya sudah lewat, dengan tombol", async () => {
    const html = await detail();
    const warnings = html.match(/name="trancheId" value="([^"]+)"/g);
    expect(warnings).toEqual(['name="trancheId" value="t1"']);
    expect(text(html)).toMatch(/Penarikan 12 Jan 2026 \(1\)[^]*1\.500\.000,00[^]*12 Jul 2026/);
  });

  it("tanpa izin transaksi peringatan tetap tampil tanpa tombol", async () => {
    perms.denied = new Set(["transaction.write"]);
    const html = await detail();
    expect(html).not.toContain('name="trancheId"');
    expect(text(html)).toContain("Periode bunga berakhir");
  });

  it("tidak memperingatkan bila belum ada yang lewat", async () => {
    seed({ v_tranche_position: [TRANCHES[1]] });
    expect(text(await detail())).not.toContain("Periode bunga berakhir");
  });

  it("kembali ke kertas kerja", async () => {
    const fd = new FormData();
    fd.set("facilityId", "f1");
    fd.set("trancheId", "t1");
    await expect(rolloverAction(fd)).rejects.toThrow(/REDIRECT \/intercompany\/facilities\/f1\?tab=kertas-kerja/);
  });

  it("layar jatuh tempo menaut ke kertas kerja dan menamai penarikan", async () => {
    const html = renderToStaticMarkup(await DueDatesPage({ searchParams: Promise.resolve({ tab: "all" }) }));
    expect(html).toContain('href="/intercompany/facilities/f1?tab=kertas-kerja"');
    expect(html).toContain("AGR-001 · Penarikan 12 Jan 2026 (2)");
    expect(text(html)).not.toMatch(/tranche/i);
  });
});

describe("AC-5 tanpa kata tranche", () => {
  it("label memakai tanggal pencairan dan membedakan tanggal yang sama", () => {
    expect([...drawdownLabels(TRANCHES).entries()]).toEqual([
      ["t1", "Penarikan 12 Jan 2026 (1)"], ["t2", "Penarikan 12 Jan 2026 (2)"], ["t3", "Penarikan 05 Mar 2026"],
    ]);
    expect(drawdownLabels([...TRANCHES].reverse()).get("t1")).toBe("Penarikan 12 Jan 2026 (1)");
  });

  it("halaman agreement tanpa kata tranche dan tanpa kolom Trc", async () => {
    for (const tab of ["kertas-kerja", "riwayat", "persetujuan"]) {
      const html = await detail("f1", { tab });
      expect(text(html), tab).not.toMatch(/tranche|\bTrc\b/i);
    }
  });

  it("form transaksi memilih penarikan dan mengirim id yang dipilih", () => {
    const tr = (id: string, label: string) => ({ id, label, no: 1, outstanding: "1000", periodStart: null, periodEnd: null, margin: "0.01" });
    const html = renderToStaticMarkup(createElement(TxnForm, {
      facility: { id: "f1", agreement: "AGR-001", ccy: "USD", period: 3, undrawn: "1", benchmark: "TERM_SOFR" },
      tranches: [tr("t1", "Penarikan 12 Jan 2026 (1)"), tr("t2", "Penarikan 12 Jan 2026 (2)")],
      todayIso: "2026-09-24", initialType: "SETTLEMENT", initialTranche: "t2",
    }));
    expect(html).toContain('<option value="t2" selected="">Penarikan 12 Jan 2026 (2)');
    expect(text(html)).not.toMatch(/tranche/i);
  });

  it("pelunasan dihitung terhadap penarikan kedua pada tanggal yang sama, dan galatnya menyebut labelnya", async () => {
    const input = { facilityId: "f1", txnType: "SETTLEMENT" as const, trancheId: "t2", disbursementDate: "2026-04-12", days: 90, manualRate: { rate: "0.05", rateBasedDate: "2026-04-09" } };
    const ok = await previewTransaction({ ...input, settlementPrincipal: "100" });
    expect(ok.tranche).toMatchObject({ no: 2, outstanding: "900000" });
    const over = await previewTransaction({ ...input, settlementPrincipal: "99999999" });
    expect(over.errors.join(" ")).toContain("Penarikan 12 Jan 2026 (2)");
    expect([...over.errors, ...over.warnings].join(" ")).not.toMatch(/tranche/i);
  });

  it("detail transaksi tanpa kata tranche", async () => {
    seed({ transaction_allocation: [{ transaction_id: "tx1", principal_amount: "5", loan_tranche: { id: "t1", tranche_no: 1 } }] });
    const html = renderToStaticMarkup(await TxnDetailPage({ params: Promise.resolve({ id: "f1", txnId: "tx1" }) }));
    expect(text(html)).toContain("Penarikan 12 Jan 2026 (1)");
    expect(text(html)).not.toMatch(/tranche/i);
  });

  it("rollover menyimpan catatan dan pesan dengan label penarikan", async () => {
    const message = await rolloverTranche(null, "t1");
    const saved = holder.db!.tables.loan_transaction.at(-1)!;
    expect(message).toContain("Penarikan 12 Jan 2026 (1)");
    expect(saved.remarks).toContain("Penarikan 12 Jan 2026 (1)");
    expect(saved.tranche_id).toBe("t1");
    expect(`${message} ${saved.remarks}`).not.toMatch(/tranche/i);
  });

  it("pengingat otomatis dan manual tanpa kata tranche, kunci tidak berubah", async () => {
    seed({
      reminder_rule: [{ code: "R6", is_active: true, lead_days_min: 0, notify_pama: true, notify_party: false }],
      v_tranche_position: [TRANCHES[0]],
    });
    await runJob("ReminderDispatchJob", null);
    const fd = new FormData();
    fd.append("tranche", "t1");
    await expect(sendManualReminder(fd)).rejects.toThrow(/REDIRECT/);
    const sent = holder.db!.tables.reminder_log;
    expect(sent).toHaveLength(2);
    expect(sent[0].dedupe_key).toBe("R6|t1|2026-07-12");
    for (const m of sent) expect(`${m.subject} ${m.body}`).not.toMatch(/tranche/i);
    expect(sent[0].subject).toContain("Penarikan 12 Jan 2026");
  });

  it("dashboard memberi label penarikan", async () => {
    const d = await dashboardData("USD");
    expect(d.overdue.map((o) => o.drawdownLabel)).toEqual(["Penarikan 12 Jan 2026 (1)"]);
  });

  it("kertas kerja Excel mencatat penarikan tiap baris tanpa lembar tranche", async () => {
    const res = await exportGet(new Request("http://x/api/export/working-paper/f1"), { params: Promise.resolve({ slug: ["working-paper", "f1"] }) } as never);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await res.arrayBuffer());
    const cells: string[] = [];
    wb.worksheets.forEach((ws) => ws.eachRow((r) => (r.values as unknown[]).forEach((v) => typeof v === "string" && cells.push(v))));
    expect(wb.worksheets.map((w) => w.name)).toEqual(["Kertas Kerja", "Penarikan"]);
    expect(cells.filter((c) => c === "Penarikan 12 Jan 2026 (1)").length).toBeGreaterThanOrEqual(2);
    expect(cells.join(" ")).not.toMatch(/tranche/i);
  });

  it("laporan aging dan utilisasi tanpa kata tranche", async () => {
    const aging = await reportById("RPT-05")!.run({ asOf: "2026-09-24" });
    const util = await reportById("RPT-07")!.run({});
    const shown = [reportById("RPT-05")!.desc, ...aging.columns.map((c) => c.header), ...util.columns.map((c) => c.header), ...aging.rows.flatMap((r) => Object.values(r))].join(" ");
    expect(shown).toContain("Penarikan 12 Jan 2026 (1)");
    expect(shown).not.toMatch(/tranche/i);
  });

  it("pesan galat database tentang reversal diterjemahkan", async () => {
    Object.assign(holder.db!, { rpc: async () => ({ error: { message: "Tranche #2 sudah memiliki pelunasan terposting. Reversal pelunasannya lebih dulu." } }) });
    const fd = new FormData();
    Object.entries({ id: "tx1", facilityId: "f1", reason: "uji" }).forEach(([k, v]) => fd.set(k, v));
    const url = await reverseTxn(fd).then(() => "", (e: Error) => decodeURIComponent(e.message.replace(/\+/g, " ")));
    expect(url).toContain("err=Penarikan 12 Jan 2026 (2) sudah memiliki pelunasan terposting");
    expect(url).not.toMatch(/tranche #/i);
  });

  it("tidak ada teks kode aplikasi yang menyebut tranche", () => {
    const files = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) return name === "__tests__" || name === "testing" ? [] : files(path);
      return /\.tsx?$/.test(name) ? [path] : [];
    });
    const identifiers = /\b\w+_tranche\w*|\btranche_\w+|\bTRANCHE(_[A-Z]+)?\b|[?&]tab=tranche|[?&]tranche=/g;
    const hits: string[] = [];
    for (const path of files("src")) {
      const tree = ts.createSourceFile(path, readFileSync(path, "utf8"), ts.ScriptTarget.Latest, true, path.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
      const visit = (node: ts.Node) => {
        if (ts.isStringLiteralLike(node) || ts.isJsxText(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)) {
          const value = node.text.trim();
          if (value !== "tranche" && value !== "trancheId" && /tranche/i.test(value.replace(identifiers, ""))) hits.push(`${path}: ${value}`);
        }
        ts.forEachChild(node, visit);
      };
      visit(tree);
    }
    expect(hits).toEqual([]);
  });
});

const pdf = (name: string) => new File([new TextEncoder().encode("%PDF-1.4 uji")], name, { type: "application/pdf" });

describe("AC-6 amandemen dari agreement", () => {
  it("tombol hanya untuk agreement aktif dan pengguna yang boleh menulis", async () => {
    const button = 'href="/intercompany/facilities/f1/amendments/new"';
    expect(await detail()).toContain(button);
    perms.denied = new Set(["facility.write"]);
    expect(await detail()).not.toContain(button);
    perms.denied.clear();
    expect(await detail("f2")).not.toContain("/amendments/new");
    seed({ v_facility_position: [{ ...FACILITIES[0], status: "CLOSED" }] });
    expect(await detail()).not.toContain(button);
  });

  it("lampiran persetujuan amandemen disimpan pada amandemennya, lalu kembali ke Info & Riwayat", async () => {
    seed({ facility_amendment: [], facility_approval: [], attachment: [] });
    const fd = new FormData();
    Object.entries({ facilityId: "f1", amendment_type: "AMOUNT", amendment_date: "2026-01-01", new_plafond: "12000000", borrowing_ok: "on", boc_ok: "on", policy_ack: "on" })
      .forEach(([k, v]) => fd.set(k, v));
    fd.set("file_amendment", pdf("amd.pdf"));
    fd.set("file_borrowing", pdf("borrowing.pdf"));
    fd.set("file_boc", pdf("boc.pdf"));
    await expect(createAmendment(undefined, fd)).rejects.toThrow(/REDIRECT \/intercompany\/facilities\/f1\?tab=riwayat/);
    const amendment = holder.db!.tables.facility_amendment[0].id;
    expect(holder.db!.tables.attachment.map((a) => [a.entity_type, a.entity_id, a.category])).toEqual([
      ["AMENDMENT", amendment, "AMENDMENT"],
      ["AMENDMENT", amendment, "BORROWING_APPROVAL"],
      ["AMENDMENT", amendment, "BOC_APPROVAL"],
    ]);
  });
});

describe("AC-7 riwayat per agreement", () => {
  const history = async () => between(await detail("f1", { tab: "riwayat" }), 'aria-label="Riwayat agreement"', "</ol>");

  it("berurutan, tiap langkah dengan lampirannya, tanpa transaksi dan tanpa berkas terhapus", async () => {
    const html = await history();
    const order = ["Perjanjian awal", "Borrowing Approval", "BoC Approval", "Fasilitas diaktifkan", "Amandemen 1", "Amandemen 2"];
    const positions = order.map((label) => html.indexOf(`>${label}<`));
    expect(positions.every((p) => p >= 0)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    const step = (from: string, to?: string) => between(html, `>${from}<`, to ? `>${to}<` : undefined);
    expect(step("Perjanjian awal", "Borrowing Approval")).toContain("perjanjian.pdf");
    expect(step("Borrowing Approval", "BoC Approval")).toContain("borrowing.pdf");
    expect(step("BoC Approval", "Fasilitas diaktifkan")).toContain("boc.pdf");
    expect(step("BoC Approval", "Fasilitas diaktifkan")).not.toContain("boc-amandemen-2.pdf");
    expect(step("Amandemen 1", "Amandemen 2")).toContain("addendum-1.pdf");
    expect(step("Amandemen 2")).toContain("boc-amandemen-2.pdf");
    expect(html).toContain('href="/api/attachments/d1"');
    expect(html).not.toContain("bukti-transfer.pdf");
    expect(html).not.toContain("pendukung.pdf");
    expect(html).not.toContain("sudah-dihapus.pdf");
    expect(text(html)).toContain("Rina Penguji");
    expect(text(html)).toContain("Hendra Penguji");
  });

  it("tanpa log persetujuan, langkah dari persetujuan dan amandemen tetap ada", async () => {
    holder.db!.tables.approval_log = [];
    const html = await history();
    for (const label of ["Perjanjian awal", "Borrowing Approval", "BoC Approval", "Amandemen 1"]) expect(html).toContain(`>${label}<`);
    expect(html).not.toContain(">Fasilitas diaktifkan<");
  });

  it("dokumen lain tetap bisa dilihat, diunggah, dan dihapus sesuai kunci dan izin", async () => {
    const html = await detail("f1", { tab: "riwayat" });
    const other = between(html, "Dokumen lain", "JEJAK-AUDIT");
    expect(other).toContain("pendukung.pdf");
    expect(other).toContain("bukti-transfer.pdf");
    expect(other).toContain("Transaksi baris 1");
    expect(other).toContain('name="category"');
    expect(html).not.toContain("sudah-dihapus.pdf");
    const deletable = [...html.matchAll(/name="id" value="(d\d)"/g)].map((m) => m[1]);
    expect(deletable.sort()).toEqual(["d6", "d7"]);
    perms.denied = new Set(["facility.write"]);
    const readonly = await detail("f1", { tab: "riwayat" });
    expect(readonly).not.toMatch(/name="id" value="d\d"/);
    expect(readonly).not.toContain('name="category"');
  });
});
