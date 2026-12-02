import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeDb } from "@/lib/testing/fake-supabase";
import { holder } from "@/lib/testing/mocks";
import {
  closeFeeMonth, confirmCashFacility, createCashFacility, recordCashEvent, reverseCashEvent,
} from "@/app/(app)/bank-loans/cash/actions";
import { listFacilities, loadDetail } from "@/app/(app)/bank-loans/cash/store";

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
  start_date: "2026-01-01", end_date: "2028-12-31", margin_1m: "0.01500000", margin_3m: null, margin_6m: null, arrangement_fee: "0.0000",
  fee_basis: "UNDRAWN", fee_tiers: { UNDRAWN: [{ minRatio: "0", rate: "0.001" }] }, fee_payment_days: ["05-25"], status: "ACTIVE",
  borrowing_approval_ok: true, boc_approval_ok: true, is_deleted: false,
};
const event = (seq: number, extra: Record<string, unknown>) => ({
  id: `e${seq}`, facility_id: "f1", seq, drawdown_id: null, amount: null, tenor: null, benchmark_rate: null, period_start: null,
  reverses_event_id: null, ...extra,
});
const drawn = event(1, { event_type: "DRAWDOWN", event_date: "2026-05-08", amount: "400000000.0000", tenor: "1M", benchmark_rate: "0.02000000" });

const approvalDocs = (entity: string, id: string) =>
  ["BORROWING_APPROVAL", "BOC_APPROVAL"].map((category) => ({ id: `${id}-${category}`, entity_type: entity, entity_id: id, category, file_name: `${category}.pdf`, is_deleted: false }));

const rows = (table: string) => holder.db!.tables[table] ?? [];
const form = (values: Record<string, string>) => {
  const fd = new FormData();
  Object.entries(values).forEach(([k, v]) => fd.set(k, v));
  return fd;
};
async function outcome(run: Promise<unknown>) {
  try {
    return { state: await run };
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

beforeEach(() => {
  access.denied = false;
  seed();
});

const facilityForm = {
  bank_id: "b1", agreement_number: "BNK-NEW", currency_code: "IDR", facility_type: "REVOLVING", plafond_amount: "500000000",
  start_date: "2026-01-01", end_date: "2027-12-31", margin_1m_pct: "1.5", margin_3m_pct: "", margin_6m_pct: "", arrangement_fee: "0",
  fee_basis: "UNDRAWN", tiers_undrawn: "0 ; 0.10", tiers_utilization: "", fee_payment_days: "05-25", borrowing_ok: "on", boc_ok: "on",
};

describe("AC-1 daftar dan detail", () => {
  it("memuat fasilitas yang belum dihapus, termasuk yang periodenya sudah berakhir", async () => {
    seed({ bank_cash_event: [drawn] }, {});
    holder.db!.tables.bank_cash_facility.push(
      { ...facilityRow, id: "f2", agreement_number: "OLD", end_date: "2026-05-31" },
      { ...facilityRow, id: "f3", agreement_number: "GONE", is_deleted: true },
    );
    const list = await listFacilities("2026-06-10");
    expect(list.map((f) => f.agreementNumber).sort()).toEqual(["BNK-1", "OLD"]);
    expect(list.find((f) => f.agreementNumber === "BNK-1")).toMatchObject({ outstanding: "400000000.0000", undrawn: "600000000.0000" });
    expect(list.find((f) => f.agreementNumber === "OLD")?.ended).toBe(true);
  });

  it("detail fasilitas yang tidak ada atau sudah dihapus bernilai kosong, bukan galat server", async () => {
    expect(await loadDetail("tidak-ada", "2026-06-10")).toBeNull();
    holder.db!.tables.bank_cash_facility.push({ ...facilityRow, id: "f9", is_deleted: true });
    expect(await loadDetail("f9", "2026-06-10")).toBeNull();
    expect(await loadDetail("f1", "2026-06-10")).toMatchObject({ canRecord: true, lastSeq: 0 });
  });
});

describe("AC-2 fasilitas baru", () => {
  it("selalu menyimpan DRAFT dengan centang kosong, juga bila centang dikirim", async () => {
    const r = await outcome(createCashFacility(undefined, form(facilityForm)));
    expect(r.path).toMatch(/^\/bank-loans\/cash\/bank_cash_facility-/);
    expect(rows("bank_cash_facility").at(-1)).toMatchObject({
      agreement_number: "BNK-NEW", status: "DRAFT", margin_1m: "0.015", plafond_amount: "500000000", borrowing_approval_ok: false, boc_approval_ok: false,
      fee_tiers: { UNDRAWN: [{ minRatio: "0", rate: "0.001" }] }, fee_payment_days: ["05-25"], created_by: "u1",
    });
  });

  it.each([["borrowing_ok"], ["boc_ok"]])("tetap DRAFT bila centang %s kosong", async (box) => {
    await outcome(createCashFacility(undefined, form({ ...facilityForm, [box]: "" })));
    expect(rows("bank_cash_facility").at(-1)).toMatchObject({ status: "DRAFT" });
  });

  it("menolak masukan salah dan tidak menyimpan apa pun", async () => {
    const r = await createCashFacility(undefined, form({ ...facilityForm, end_date: "2025-01-01" }));
    expect(r).toMatchObject({ error: expect.stringMatching(/akhir/i) });
    expect(rows("bank_cash_facility")).toHaveLength(1);
  });

  it("menolak nomor perjanjian yang sama", async () => {
    const r = await createCashFacility(undefined, form({ ...facilityForm, agreement_number: "BNK-1" }));
    expect(r).toMatchObject({ error: expect.stringMatching(/sudah dipakai|duplikat/i) });
    expect(rows("bank_cash_facility")).toHaveLength(1);
  });

  it("galat simpan tidak meninggalkan fasilitas setengah jadi", async () => {
    holder.db!.failNext("bank_cash_facility", "insert", "koneksi putus");
    expect(await createCashFacility(undefined, form(facilityForm))).toMatchObject({ error: expect.stringMatching(/koneksi putus/) });
    expect(rows("bank_cash_facility")).toHaveLength(1);
  });

  it("pengguna tanpa izin tulis ditolak", async () => {
    access.denied = true;
    await expect(createCashFacility(undefined, form(facilityForm))).rejects.toThrow(/izin/);
    expect(rows("bank_cash_facility")).toHaveLength(1);
  });

  it("konfirmasi DRAFT menjadi ACTIVE hanya dengan kedua centang, tanpa mengubah margin", async () => {
    seed({ attachment: approvalDocs("BANK_CASH_FACILITY", "f1") }, { status: "DRAFT", borrowing_approval_ok: false, boc_approval_ok: false });
    const half = await outcome(confirmCashFacility(form({ id: "f1", borrowing_ok: "on" })));
    expect(half.err).toMatch(/BOC/);
    expect(rows("bank_cash_facility")[0]).toMatchObject({ status: "DRAFT" });
    const done = await outcome(confirmCashFacility(form({ id: "f1", borrowing_ok: "on", boc_ok: "on" })));
    expect(done.ok).toBeTruthy();
    expect(rows("bank_cash_facility")[0]).toMatchObject({ status: "ACTIVE", boc_approval_ok: true, margin_1m: "0.01500000", updated_by: "u1" });
  });
});

const drawForm = (extra: Record<string, string> = {}) =>
  form({ facility_id: "f1", type: "DRAWDOWN", seen: "0", date: "2026-05-08", amount: "400000000", tenor: "1M", benchmark_pct: "2", ...extra });

describe("AC-4 mencatat transaksi", () => {
  it("menyimpan drawdown dengan nomor urut berikutnya", async () => {
    const r = await outcome(recordCashEvent(drawForm()));
    expect(r.ok).toBeTruthy();
    expect(rows("bank_cash_event")).toHaveLength(1);
    expect(rows("bank_cash_event")[0]).toMatchObject({
      facility_id: "f1", seq: 1, event_type: "DRAWDOWN", event_date: "2026-05-08", amount: "400000000", tenor: "1M", benchmark_rate: "0.02",
      drawdown_id: null, created_by: "u1",
    });
  });

  it("menyimpan rate periode dan pembayaran bunga dengan kolom yang benar", async () => {
    seed({ bank_cash_event: [{ ...drawn, benchmark_rate: null }] });
    await outcome(recordCashEvent(form({ facility_id: "f1", type: "RATE", seen: "1", drawdown_id: "e1", period_start: "2026-05-08", benchmark_pct: "2.25" })));
    expect(rows("bank_cash_event").at(-1)).toMatchObject({ seq: 2, event_type: "RATE", event_date: "2026-05-08", drawdown_id: "e1", benchmark_rate: "0.0225" });
    await outcome(recordCashEvent(form({ facility_id: "f1", type: "ROLLOVER", seen: "2", drawdown_id: "e1", date: "2026-06-08", benchmark_pct: "" })));
    await outcome(recordCashEvent(form({ facility_id: "f1", type: "INTEREST_PAYMENT", seen: "3", drawdown_id: "e1", period_start: "2026-05-08", date: "2026-06-10", amount: "1291666.6667" })));
    expect(rows("bank_cash_event").at(-1)).toMatchObject({ seq: 4, event_type: "INTEREST_PAYMENT", period_start: "2026-05-08", event_date: "2026-06-10", amount: "1291666.6667" });
  });

  it("menolak drawdown di atas sisa plafon tanpa menyimpan", async () => {
    const r = await outcome(recordCashEvent(drawForm({ amount: "1000000001" })));
    expect(r.err).toMatch(/undrawn|plafon/i);
    expect(rows("bank_cash_event")).toHaveLength(0);
  });

  it("menolak pelunasan di atas pokok", async () => {
    seed({ bank_cash_event: [drawn] });
    const r = await outcome(recordCashEvent(form({ facility_id: "f1", type: "REPAYMENT", seen: "1", drawdown_id: "e1", date: "2026-06-08", amount: "400000001" })));
    expect(r.err).toBeTruthy();
    expect(rows("bank_cash_event")).toHaveLength(1);
  });

  it.each([["DRAFT"], ["CLOSED"], ["CANCELLED"]])("menolak transaksi pada fasilitas %s", async (status) => {
    seed({}, { status });
    const r = await outcome(recordCashEvent(drawForm()));
    expect(r.err).toMatch(/aktif/i);
    expect(rows("bank_cash_event")).toHaveLength(0);
  });

  it("pengiriman ganda atau tampilan usang hanya menyimpan satu baris", async () => {
    const first = await outcome(recordCashEvent(drawForm()));
    const again = await outcome(recordCashEvent(drawForm()));
    expect(first.ok).toBeTruthy();
    expect(again.err).toMatch(/berubah|muat ulang/i);
    expect(rows("bank_cash_event")).toHaveLength(1);
  });

  it("tabrakan nomor urut dari basis data ditampilkan sebagai pesan, bukan menyimpan dua baris", async () => {
    holder.db!.failNext("bank_cash_event", "insert", "duplicate key value violates unique constraint");
    const r = await outcome(recordCashEvent(drawForm()));
    expect(r.err).toMatch(/berubah|muat ulang/i);
    expect(rows("bank_cash_event")).toHaveLength(0);
  });

  it.each([
    ["koma", { amount: "1,5" }],
    ["eksponen", { amount: "1e3" }],
    ["tanggal tidak ada", { date: "2026-02-30" }],
    ["jenis tidak dikenal", { type: "WITHDRAW" }],
  ])("menolak masukan salah: %s", async (_name, change) => {
    const r = await outcome(recordCashEvent(drawForm(change)));
    expect(r.err).toBeTruthy();
    expect(rows("bank_cash_event")).toHaveLength(0);
  });

  it("menolak transaksi bertanggal di bulan yang sudah ditutup", async () => {
    seed({ bank_cash_fee_month: [{ id: "m1", facility_id: "f1", month_end: "2026-05-31" }] });
    const r = await outcome(recordCashEvent(drawForm({ date: "2026-05-20" })));
    expect(r.err).toMatch(/ditutup/i);
    expect(rows("bank_cash_event")).toHaveLength(0);
  });

  it("pengguna tanpa izin tulis ditolak", async () => {
    access.denied = true;
    await expect(recordCashEvent(drawForm())).rejects.toThrow(/izin/);
    expect(rows("bank_cash_event")).toHaveLength(0);
  });
});

describe("AC-5 koreksi", () => {
  const second = event(2, { event_type: "DRAWDOWN", event_date: "2026-06-09", amount: "200000000.0000", tenor: "1M", benchmark_rate: "0.02000000" });
  const repaid = event(3, { event_type: "REPAYMENT", event_date: "2026-06-09", drawdown_id: "e1", amount: "100000000.0000" });
  const reverse = (id: string, seen: string) => form({ facility_id: "f1", event_id: id, seen });

  it("mencatat baris pembalik dan tidak mengubah baris asal", async () => {
    seed({ bank_cash_event: [drawn, second] });
    const before = structuredClone(rows("bank_cash_event"));
    const r = await outcome(reverseCashEvent(reverse("e2", "2")));
    expect(r.ok).toBeTruthy();
    expect(rows("bank_cash_event").slice(0, 2)).toEqual(before);
    expect(rows("bank_cash_event")[2]).toMatchObject({ seq: 3, event_type: "REVERSAL", reverses_event_id: "e2", created_by: "u1" });
  });

  it("menolak membalik transaksi yang dipakai transaksi lain", async () => {
    seed({ bank_cash_event: [drawn, second, repaid] });
    const r = await outcome(reverseCashEvent(reverse("e1", "3")));
    expect(r.err).toMatch(/bergantung/i);
    expect(rows("bank_cash_event")).toHaveLength(3);
  });

  it.each([["tidak dikenal", "zzz"], ["pembalik", "e3"], ["sudah dibalik", "e2"]])("menolak target %s", async (_name, id) => {
    seed({ bank_cash_event: [drawn, second, event(3, { event_type: "REVERSAL", event_date: "2026-06-09", reverses_event_id: "e2" })] });
    const r = await outcome(reverseCashEvent(reverse(id, "3")));
    expect(r.err).toBeTruthy();
    expect(rows("bank_cash_event")).toHaveLength(3);
  });

  it("menolak membalik transaksi di bulan yang sudah ditutup", async () => {
    seed({ bank_cash_event: [drawn], bank_cash_fee_month: [{ id: "m1", facility_id: "f1", month_end: "2026-05-31" }] });
    const r = await outcome(reverseCashEvent(reverse("e1", "1")));
    expect(r.err).toMatch(/ditutup/i);
    expect(rows("bank_cash_event")).toHaveLength(1);
  });

  it("pengguna tanpa izin tulis ditolak", async () => {
    seed({ bank_cash_event: [drawn] });
    access.denied = true;
    await expect(reverseCashEvent(reverse("e1", "1"))).rejects.toThrow(/izin/);
    expect(rows("bank_cash_event")).toHaveLength(1);
  });
});

describe("AC-6 tutup bulan commitment fee", () => {
  const close = (month: string, facility = "f1") => form({ facility_id: facility, month_end: month });
  const monthRow = (month_end: string) => ({ id: "m" + month_end, facility_id: "f1", month_end });
  const earlier = ["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30"].map(monthRow);

  it("menyimpan snapshot yang sama dengan working paper", async () => {
    seed({ bank_cash_event: [drawn], bank_cash_fee_month: earlier });
    const sheet = (await loadDetail("f1", "2026-06-10"))!.feeFor("2026-05-31");
    const r = await outcome(closeFeeMonth(close("2026-05-31")));
    expect(r.ok).toBeTruthy();
    expect(rows("bank_cash_fee_month")).toHaveLength(5);
    expect(rows("bank_cash_fee_month").at(-1)).toMatchObject({
      facility_id: "f1", month_end: "2026-05-31", period_from: sheet.accrued.from, fee_basis: "UNDRAWN", official_amount: sheet.accrued.byUndrawn, created_by: "u1",
    });
    expect(rows("bank_cash_fee_month").at(-1)!.segments).toEqual(sheet.segments);
  });

  it("menolak menutup bulan yang sama dua kali", async () => {
    seed({ bank_cash_fee_month: earlier });
    await outcome(closeFeeMonth(close("2026-05-31")));
    const again = await outcome(closeFeeMonth(close("2026-05-31")));
    expect(again.err).toMatch(/sudah ditutup/i);
    expect(rows("bank_cash_fee_month")).toHaveLength(5);
  });

  it("menolak menutup bulan bila bulan sebelumnya belum ditutup, dan bulan awal fasilitas boleh pertama", async () => {
    seed({ bank_cash_fee_month: earlier.slice(0, 3) });
    const skipped = await outcome(closeFeeMonth(close("2026-05-31")));
    expect(skipped.err).toMatch(/Tutup bulan 2026-04-30 dulu/);
    expect(rows("bank_cash_fee_month")).toHaveLength(3);
    seed();
    expect((await outcome(closeFeeMonth(close("2026-01-31")))).ok).toBeTruthy();
    expect((await outcome(closeFeeMonth(close("2026-03-31")))).err).toMatch(/Tutup bulan 2026-02-28 dulu/);
  });

  it("transaksi bulan yang belum ditutup tetap bisa dicatat setelah bulan berurutan ditutup", async () => {
    seed({ bank_cash_fee_month: earlier.slice(0, 2) });
    expect((await outcome(recordCashEvent(drawForm({ date: "2026-04-10" })))).ok).toBeTruthy();
  });

  it("menolak bulan yang belum berakhir dan tanggal yang bukan akhir bulan", async () => {
    expect((await outcome(closeFeeMonth(close("2026-06-30")))).err).toMatch(/belum berakhir/i);
    expect((await outcome(closeFeeMonth(close("2026-05-30")))).err).toMatch(/akhir bulan/i);
    expect(rows("bank_cash_fee_month")).toHaveLength(0);
  });

  it("menolak bulan tanpa segmen dan tanpa dasar fee yang lengkap", async () => {
    expect((await outcome(closeFeeMonth(close("2025-12-31")))).err).toMatch(/segmen|periode/i);
    seed({}, { fee_basis: null });
    expect((await outcome(closeFeeMonth(close("2026-05-31")))).err).toMatch(/tarif/i);
    expect(rows("bank_cash_fee_month")).toHaveLength(0);
  });

  it("pengguna tanpa izin tulis ditolak", async () => {
    access.denied = true;
    await expect(closeFeeMonth(close("2026-05-31"))).rejects.toThrow(/izin/);
    expect(rows("bank_cash_fee_month")).toHaveLength(0);
  });
});
