import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeDb } from "@/lib/testing/fake-supabase";
import { holder } from "@/lib/testing/mocks";
import { amendCashFacility } from "@/app/(app)/bank-loans/cash/actions";
import { listFacilities, loadDetail } from "@/app/(app)/bank-loans/cash/store";
import { parseAmendmentInput } from "@/lib/bank-cash-input";
import { termsAt } from "@/lib/calc/bank";
import { detailOf, facilityFromRow, feeSheet, summarizeFacility, versionHistory, type AmendmentRow, type EventRow, type FacilityRow } from "@/lib/data/bank-cash";
import { attachAmendments } from "@/lib/data/bank-cash-load";
import { bankSummary, summaryReportRows } from "@/lib/data/bank-cash-overview";

const access = vi.hoisted(() => ({ denied: false }));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", async () => (await import("@/lib/testing/mocks")).supabaseMock);
vi.mock("@/lib/session", () => ({
  requirePermission: async () => {
    if (access.denied) throw new Error('Role Treasury Manager tidak memiliki izin "facility.write" untuk tindakan ini.');
    return { user: { id: "u1", full_name: "Penguji" }, role: "TREASURY_ADMIN", roleLabel: "Treasury Admin" };
  },
}));
vi.mock("next/navigation", async () => (await import("@/lib/testing/mocks")).navigationMock);
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/today", () => ({ today: () => "2026-06-10" }));

const facilityRow = {
  id: "f1", bank_id: "b1", agreement_number: "BNK-1", currency_code: "IDR", facility_type: "REVOLVING", plafond_amount: "1000000000.0000",
  start_date: "2026-01-01", end_date: "2028-12-31", margin_1m: "0.01500000", margin_3m: "0.02000000", margin_6m: null, arrangement_fee: "0.0000",
  fee_basis: "UNDRAWN", fee_tiers: { UNDRAWN: [{ minRatio: "0", rate: "0.001" }] }, fee_payment_days: ["05-25"], status: "ACTIVE",
  borrowing_approval_ok: true, boc_approval_ok: true, is_deleted: false, bank: { name: "Bank A" },
};
const event = (seq: number, extra: Record<string, unknown>) => ({
  id: `e${seq}`, facility_id: "f1", seq, drawdown_id: null, amount: null, tenor: null, benchmark_rate: null, period_start: null, reverses_event_id: null, ...extra,
});
const drawn = event(1, { event_type: "DRAWDOWN", event_date: "2026-05-08", amount: "400000000.0000", tenor: "1M", benchmark_rate: "0.02000000" });
const amendmentRow = (no: number, extra: Partial<AmendmentRow> = {}): AmendmentRow & { facility_id: string } => ({
  id: `a${no}`, facility_id: "f1", amendment_no: no, effective_from: "2026-03-01", amendment_types: ["MARGIN"], new_plafond: null, new_end_date: null,
  new_margin_1m: null, new_margin_3m: "0.03000000", new_margin_6m: null, borrowing_approval_ok: false, boc_approval_ok: false, ...extra,
});

const rows = (table: string) => holder.db!.tables[table] ?? [];
const form = (values: Record<string, string>) => {
  const fd = new FormData();
  Object.entries(values).forEach(([k, v]) => fd.set(k, v));
  return fd;
};
async function outcome(run: Promise<unknown>) {
  try {
    return { state: (await run) as { error?: string } | undefined };
  } catch (e) {
    const m = /^REDIRECT (.+)$/.exec(e instanceof Error ? e.message : "");
    if (!m) throw e;
    const u = new URL(m[1], "http://x");
    return { path: u.pathname, ok: u.searchParams.get("ok"), err: u.searchParams.get("err") };
  }
}
const seed = (extra: Record<string, unknown[]> = {}, facility: Record<string, unknown> = {}) =>
  (holder.db = createFakeDb({
    bank: [{ id: "b1", name: "Bank A", is_deleted: false }],
    bank_cash_facility: [{ ...facilityRow, ...facility }],
    ...(extra as Record<string, Record<string, unknown>[]>),
  }));

const base = { facility_id: "f1", seen: "0", effective_from: "2026-06-10", plafond_amount: "1000000000", end_date: "2028-12-31", margin_1m_pct: "1.5", margin_3m_pct: "2", margin_6m_pct: "" };
const amend = (over: Record<string, string> = {}) => outcome(amendCashFacility(undefined, form({ ...base, ...over })));

beforeEach(() => {
  access.denied = false;
  seed({ bank_cash_event: [drawn] });
});

const terms = { plafond: "1000000000", end: "2028-12-31", margins: { "1M": "0.015", "3M": "0.02" } };
const parse = (over: Record<string, string> = {}) => parseAmendmentInput({ ...base, ...over }, () => terms);

describe("AC-3 membaca isian amandemen", () => {
  it("hanya mencatat bidang yang berubah dan menurunkan jenisnya", () => {
    expect(parse({ margin_3m_pct: "3" })).toMatchObject({ types: ["MARGIN"], version: { from: "2026-06-10", margins: { "3M": "0.03" } }, seen: 0 });
    const combined = parse({ plafond_amount: "1500000000", end_date: "2029-12-31", margin_1m_pct: "1.25", borrowing_ok: "on", boc_ok: "on" });
    expect(combined.types).toEqual(["PLAFOND", "END_DATE", "MARGIN"]);
    expect(combined.version).toEqual({ from: "2026-06-10", plafond: "1500000000", end: "2029-12-31", margins: { "1M": "0.0125" } });
  });

  it("menolak isian tanpa perubahan", () => {
    expect(() => parse()).toThrow(/Tidak ada yang berubah/);
  });

  it("perubahan plafon atau tanggal akhir butuh kedua centang, margin saja tidak", () => {
    expect(() => parse({ plafond_amount: "1200000000" })).toThrow(/centang Borrowing Approval dan BOC Approval/);
    expect(() => parse({ end_date: "2029-12-31", borrowing_ok: "on" })).toThrow(/centang/);
    expect(parse({ margin_3m_pct: "3" }).borrowingOk).toBe(false);
  });

  it.each([
    ["plafon dengan koma", { plafond_amount: "1,200,000,000", borrowing_ok: "on", boc_ok: "on" }, /Plafon baru/],
    ["plafon eksponen", { plafond_amount: "1e9", borrowing_ok: "on", boc_ok: "on" }, /Plafon baru/],
    ["plafon nol", { plafond_amount: "0", borrowing_ok: "on", boc_ok: "on" }, /lebih dari nol/],
    ["margin huruf", { margin_3m_pct: "dua" }, /Margin 3M/],
    ["margin nol", { margin_3m_pct: "0" }, /lebih dari nol/],
    ["margin di atas 50 persen", { margin_3m_pct: "51" }, /50%/],
    ["tanggal berlaku mustahil", { effective_from: "2026-02-30" }, /bukan tanggal yang valid/],
    ["tanggal akhir mustahil", { end_date: "2029-02-30", borrowing_ok: "on", boc_ok: "on" }, /bukan tanggal yang valid/],
    ["nomor urut bukan angka", { seen: "-1" }, /Formulir tidak lengkap/],
  ])("menolak %s", (_label, over, message) => {
    expect(() => parse(over)).toThrow(message);
  });
});

describe("AC-3 menyimpan amandemen", () => {
  it("menyimpan amandemen margin saja tanpa centang dan memberinya nomor 1", async () => {
    const r = await amend({ margin_3m_pct: "3" });
    expect(r.path).toBe("/bank-loans/cash/f1");
    expect(r.ok).toMatch(/Amandemen dicatat/);
    expect(rows("bank_cash_amendment")).toEqual([
      expect.objectContaining({
        facility_id: "f1", amendment_no: 1, effective_from: "2026-06-10", amendment_types: ["MARGIN"], new_plafond: null, new_end_date: null,
        new_margin_1m: null, new_margin_3m: "0.03", new_margin_6m: null, borrowing_approval_ok: false, boc_approval_ok: false, created_by: "u1",
      }),
    ]);
  });

  it("menyimpan amandemen gabungan dengan kedua centang", async () => {
    const r = await amend({ plafond_amount: "1500000000", end_date: "2029-12-31", margin_1m_pct: "1.25", borrowing_ok: "on", boc_ok: "on", notes: "perpanjangan" });
    expect(r.ok).toBeTruthy();
    expect(rows("bank_cash_amendment")[0]).toMatchObject({
      amendment_types: ["PLAFOND", "END_DATE", "MARGIN"], new_plafond: "1500000000", new_end_date: "2029-12-31", new_margin_1m: "0.0125",
      borrowing_approval_ok: true, boc_approval_ok: true, notes: "perpanjangan",
    });
  });

  it("amandemen kedua memakai nomor berikutnya dan syarat yang sudah diamandemen", async () => {
    await amend({ margin_3m_pct: "3" });
    const r = await amend({ seen: "1", effective_from: "2026-07-01", margin_3m_pct: "3" });
    expect(r.state?.error).toMatch(/Tidak ada yang berubah/);
    const ok = await amend({ seen: "1", effective_from: "2026-07-01", margin_3m_pct: "3.5" });
    expect(ok.ok).toBeTruthy();
    expect(rows("bank_cash_amendment").map((a) => a.amendment_no)).toEqual([1, 2]);
  });

  it("menolak plafon di bawah outstanding pada tanggal berlaku", async () => {
    const r = await amend({ plafond_amount: "300000000", borrowing_ok: "on", boc_ok: "on" });
    expect(r.state?.error).toMatch(/di bawah outstanding/);
    expect(rows("bank_cash_amendment")).toHaveLength(0);
  });

  it("menolak tanggal akhir sebelum akhir periode drawdown yang masih terbuka", async () => {
    const r = await amend({ effective_from: "2026-05-20", end_date: "2026-06-01", borrowing_ok: "on", boc_ok: "on" });
    expect(r.state?.error).toMatch(/sebelum akhir periode/);
    expect(rows("bank_cash_amendment")).toHaveLength(0);
  });

  it("menolak plafon atau tanggal akhir tanpa kedua centang, tanpa menyimpan apa pun", async () => {
    expect((await amend({ plafond_amount: "1200000000" })).state?.error).toMatch(/centang/);
    expect(rows("bank_cash_amendment")).toHaveLength(0);
  });

  it("menolak tanggal berlaku sebelum fasilitas mulai", async () => {
    expect((await amend({ effective_from: "2025-12-31", margin_3m_pct: "3" })).state?.error).toMatch(/sebelum fasilitas mulai/);
  });

  it("menolak tanggal berlaku sebelum atau sama dengan amandemen sebelumnya", async () => {
    seed({ bank_cash_event: [drawn], bank_cash_amendment: [amendmentRow(1, { effective_from: "2026-06-10" })] });
    expect((await amend({ seen: "1", effective_from: "2026-06-01", margin_3m_pct: "4" })).state?.error).toMatch(/sesudah versi sebelumnya/);
    expect((await amend({ seen: "1", effective_from: "2026-06-10", margin_3m_pct: "4" })).state?.error).toMatch(/sesudah versi sebelumnya/);
  });

  it("menolak tanggal berlaku di dalam bulan fee yang sudah ditutup", async () => {
    seed({ bank_cash_event: [drawn], bank_cash_fee_month: [{ id: "m1", facility_id: "f1", month_end: "2026-05-31" }] });
    const r = await amend({ effective_from: "2026-05-31", margin_3m_pct: "3" });
    expect(r.state?.error).toMatch(/sudah ditutup/);
    expect((await amend({ effective_from: "2026-06-01", margin_3m_pct: "3" })).ok).toBeTruthy();
  });

  it.each(["DRAFT", "CLOSED", "CANCELLED"])("menolak fasilitas berstatus %s", async (status) => {
    seed({ bank_cash_event: [drawn] }, { status });
    expect((await amend({ margin_3m_pct: "3" })).state?.error).toMatch(/Hanya fasilitas aktif/);
    expect(rows("bank_cash_amendment")).toHaveLength(0);
  });

  it("menolak fasilitas yang tidak ada", async () => {
    expect((await amend({ facility_id: "tidak-ada", margin_3m_pct: "3" })).state?.error).toMatch(/tidak ditemukan/);
  });

  it("menolak formulir yang basi dan mencegah kirim ganda", async () => {
    expect((await amend({ margin_3m_pct: "3" })).ok).toBeTruthy();
    const again = await amend({ margin_3m_pct: "3.5", effective_from: "2026-07-01" });
    expect(again.state?.error).toMatch(/Amandemen lain baru dicatat/);
    expect(rows("bank_cash_amendment")).toHaveLength(1);
  });

  it("konflik nomor di basis data dilaporkan sebagai formulir basi", async () => {
    holder.db!.failNext("bank_cash_amendment", "insert", "duplicate key unique");
    expect((await amend({ margin_3m_pct: "3" })).state?.error).toMatch(/Amandemen lain baru dicatat/);
  });

  it("menolak pengguna tanpa izin menulis", async () => {
    access.denied = true;
    await expect(amend({ margin_3m_pct: "3" })).rejects.toThrow(/izin "facility.write"/);
    expect(rows("bank_cash_amendment")).toHaveLength(0);
  });
});

describe("AC-4 syarat yang berlaku dipakai di semua layar", () => {
  const amended = (extra: Partial<AmendmentRow>[]): FacilityRow =>
    ({ ...facilityRow, amendments: extra.map((e, i) => amendmentRow(i + 1, e)) }) as unknown as FacilityRow;
  const eventRows = [drawn] as unknown as EventRow[];

  it("memetakan amandemen menjadi versi menurut nomor", () => {
    const row = amended([{ effective_from: "2026-07-01", new_margin_3m: "0.03000000" }, { effective_from: "2026-09-01", amendment_types: ["PLAFOND"], new_margin_3m: null, new_plafond: "1500000000.0000", borrowing_approval_ok: true, boc_approval_ok: true }]);
    const { facility } = facilityFromRow(row);
    expect(facility.versions).toEqual([{ from: "2026-07-01", margins: { "3M": "0.03" } }, { from: "2026-09-01", plafond: "1500000000" }]);
    expect(termsAt(facility, "2026-10-01")).toMatchObject({ plafond: "1500000000", margins: { "1M": "0.015", "3M": "0.03" } });
  });

  it("fasilitas tanpa amandemen tidak punya versi dan tabel Versi bukan galat", () => {
    const row = { ...facilityRow } as unknown as FacilityRow;
    expect(facilityFromRow(row).facility.versions).toBeUndefined();
    expect(detailOf(row, eventRows, "2026-06-10", null)).toMatchObject({ versions: [], lastAmendmentNo: 0, canAmend: true });
  });

  it("ringkasan daftar memakai plafon dan margin yang berlaku pada tanggal itu, bukan yang awal", () => {
    const row = amended([{ effective_from: "2026-04-01", amendment_types: ["PLAFOND"], new_margin_3m: null, new_plafond: "1500000000.0000", borrowing_approval_ok: true, boc_approval_ok: true }]);
    expect(summarizeFacility(row, eventRows, "2026-06-10")).toMatchObject({ plafond: "1500000000", undrawn: "1100000000.0000", utilizationPct: "26.67" });
    expect(summarizeFacility(row, eventRows, "2026-03-01")).toMatchObject({ plafond: "1000000000.0000" });
  });

  it("peringatan halaman fee memakai tanggal akhir yang berlaku, bukan yang awal", () => {
    const extended = { ...facilityRow, end_date: "2026-06-30", amendments: [amendmentRow(1, { effective_from: "2026-05-01", amendment_types: ["END_DATE"], new_margin_3m: null, new_end_date: "2028-12-31", borrowing_approval_ok: true, boc_approval_ok: true })] } as unknown as FacilityRow;
    expect(feeSheet(extended, [], "2026-09-30", null).warnings).toEqual([]);
    const shortened = { ...facilityRow, amendments: [amendmentRow(1, { effective_from: "2026-05-01", amendment_types: ["END_DATE"], new_margin_3m: null, new_end_date: "2026-08-31", borrowing_approval_ok: true, boc_approval_ok: true })] } as unknown as FacilityRow;
    expect(feeSheet(shortened, [], "2026-09-30", null).warnings).toEqual([expect.stringContaining("sesudah fasilitas berakhir (2026-08-31)")]);
  });

  it("tabel Versi berurutan dan memuat nilai lama dan baru", () => {
    const row = amended([
      { effective_from: "2026-07-01", new_margin_3m: "0.03000000" },
      { effective_from: "2026-09-01", amendment_types: ["PLAFOND", "END_DATE"], new_margin_3m: null, new_plafond: "1500000000.0000", new_end_date: "2029-12-31", borrowing_approval_ok: true, boc_approval_ok: true },
    ]);
    const history = versionHistory({ ...row, amendments: [...row.amendments!].reverse() });
    expect(history.map((h) => h.no)).toEqual([1, 2]);
    expect(history[0].changes).toEqual([{ field: "MARGIN_3M", from: "0.02", to: "0.03" }]);
    expect(history[1].changes).toEqual([{ field: "PLAFOND", from: "1000000000.0000", to: "1500000000" }, { field: "END_DATE", from: "2028-12-31", to: "2029-12-31" }]);
    expect(history[1]).toMatchObject({ borrowingOk: true, bocOk: true });
  });

  it("detail dan daftar dari basis data memuat amandemen", async () => {
    seed({ bank_cash_event: [drawn], bank_cash_amendment: [amendmentRow(1, { effective_from: "2026-04-01", amendment_types: ["PLAFOND"], new_margin_3m: null, new_plafond: "1500000000", borrowing_approval_ok: true, boc_approval_ok: true })] });
    expect(await loadDetail("f1", "2026-06-10")).toMatchObject({ plafond: "1500000000", lastAmendmentNo: 1, versions: [expect.objectContaining({ no: 1 })] });
    expect((await listFacilities("2026-06-10"))[0]).toMatchObject({ plafond: "1500000000", undrawn: "1100000000.0000" });
  });

  it("tombol Amandemen hanya untuk fasilitas aktif", async () => {
    expect((await loadDetail("f1", "2026-06-10"))?.canAmend).toBe(true);
    for (const status of ["DRAFT", "CLOSED"]) {
      seed({}, { status });
      expect((await loadDetail("f1", "2026-06-10"))?.canAmend).toBe(false);
    }
  });

  it("Dashboard dan laporan memakai syarat yang berlaku", () => {
    const row = amended([{ effective_from: "2026-04-01", amendment_types: ["PLAFOND"], new_margin_3m: null, new_plafond: "1500000000.0000", borrowing_approval_ok: true, boc_approval_ok: true }]);
    expect(bankSummary([{ row, events: eventRows }], "2026-06-10", "IDR")).toMatchObject({ undrawn: "1100000000.0000" });
    expect(summaryReportRows([{ row, events: eventRows }], [], "2026-06-10", "IDR")[0]).toMatchObject({ plafond: "1500000000", undrawn: "1100000000.0000" });
  });
});

describe("AC-5 pemuatan per halaman", () => {
  it("memuat lebih dari 1000 amandemen tanpa terpotong", async () => {
    const facilities = Array.from({ length: 30 }, (_, i) => ({ ...facilityRow, id: `g${String(i).padStart(2, "0")}`, agreement_number: `G-${i}` }));
    const amendments = facilities.flatMap((f) => Array.from({ length: 40 }, (_, n) => ({ ...amendmentRow(n + 1), id: `${f.id}-a${n + 1}`, facility_id: f.id })));
    seed({ bank_cash_amendment: amendments });
    const loaded = await attachAmendments(facilities as unknown as FacilityRow[]);
    expect(loaded).toHaveLength(30);
    expect(loaded.every((f) => f.amendments?.length === 40)).toBe(true);
  });

  it("daftar kosong tidak memanggil basis data", async () => {
    expect(await attachAmendments([])).toEqual([]);
  });
});
