import { describe, expect, it } from "vitest";
import { accruedFee, feeSchedule, replayBank } from "@/lib/calc/bank";
import { detailOf, eventsFromRows, type EventRow, facilityFromRow, feeSheet, snapshotRow, summarizeFacility } from "@/lib/data/bank-cash";

const facilityRow = {
  id: "f1", bank_id: "b1", agreement_number: "BNK-1", currency_code: "IDR", facility_type: "REVOLVING", plafond_amount: "1000000000.0000",
  start_date: "2026-01-01", end_date: "2028-12-31", margin_1m: "0.01500000", margin_3m: null, margin_6m: null, arrangement_fee: "0.0000",
  fee_basis: "UNDRAWN", fee_tiers: { UNDRAWN: [{ minRatio: "0", rate: "0.001" }] }, fee_payment_days: ["05-25"], status: "ACTIVE", is_deleted: false,
  bank: { name: "Bank A" },
};

const ev = (seq: number, extra: Partial<EventRow>) =>
  ({ id: `e${seq}`, seq, drawdown_id: null, amount: null, tenor: null, benchmark_rate: null, period_start: null, reverses_event_id: null, ...extra }) as EventRow;

const drawn = ev(1, { event_type: "DRAWDOWN", event_date: "2026-05-08", amount: "400000000.0000", tenor: "1M", benchmark_rate: "0.02000000" });
const second = ev(2, { event_type: "DRAWDOWN", event_date: "2026-06-09", amount: "200000000.0000", tenor: "1M", benchmark_rate: "0.02000000" });
const cancelSecond = ev(3, { event_type: "REVERSAL", event_date: "2026-06-09", reverses_event_id: "e2" });
const repaid = ev(4, { event_type: "REPAYMENT", event_date: "2026-06-08", drawdown_id: "e1", amount: "400000000.0000" });

describe("AC-1 ringkasan daftar fasilitas", () => {
  it("tidak menghitung transaksi yang sudah dibalik", () => {
    const s = summarizeFacility(facilityRow, [drawn, second, cancelSecond], "2026-06-10");
    expect(s).toMatchObject({
      id: "f1", agreementNumber: "BNK-1", bank: "Bank A", currency: "IDR", status: "ACTIVE",
      outstanding: "400000000.0000", undrawn: "600000000.0000", utilizationPct: "40.00",
    });
    expect(s.margins).toEqual({ "1M": "0.015" });
  });

  it("fasilitas tanpa transaksi menampilkan nol, bukan galat", () => {
    expect(summarizeFacility(facilityRow, [], "2026-06-10")).toMatchObject({ outstanding: "0.0000", undrawn: "1000000000.0000", utilizationPct: "0.00" });
  });

  it("fasilitas yang periodenya sudah berakhir tetap dihitung dan ditandai", () => {
    const s = summarizeFacility({ ...facilityRow, end_date: "2026-05-31" }, [], "2026-12-01");
    expect(s.ended).toBe(true);
    expect(s.undrawn).toBe("1000000000.0000");
  });

  it("memetakan kolom basis data ke masukan mesin hitung", () => {
    const { facility, setup } = facilityFromRow(facilityRow);
    expect(facility).toEqual({ plafond: "1000000000.0000", facilityType: "REVOLVING", start: "2026-01-01", end: "2028-12-31", margins: { "1M": "0.015" } });
    expect(setup).toEqual({ basis: "UNDRAWN", tiers: { UNDRAWN: [{ minRatio: "0", rate: "0.001" }] }, paymentDays: ["05-25"] });
  });

  it("mengurutkan transaksi menurut nomor urut dan memetakan setiap jenis", () => {
    const rows = [
      ev(5, { event_type: "INTEREST_PAYMENT", event_date: "2026-06-10", drawdown_id: "e1", amount: "10.0000", period_start: "2026-05-08" }),
      ev(3, { event_type: "RATE", event_date: "2026-06-08", drawdown_id: "e1", benchmark_rate: "0.02100000" }),
      ev(2, { event_type: "ROLLOVER", event_date: "2026-06-08", drawdown_id: "e1", benchmark_rate: null }),
      drawn,
      ev(4, { event_type: "REPAYMENT", event_date: "2026-06-09", drawdown_id: "e1", amount: "5.0000" }),
      ev(6, { event_type: "REVERSAL", event_date: "2026-06-11", reverses_event_id: "e5" }),
    ];
    expect(eventsFromRows(rows)).toEqual([
      { type: "DRAWDOWN", id: "e1", eventId: "e1", date: "2026-05-08", amount: "400000000", tenor: "1M", benchmarkRate: "0.02" },
      { type: "ROLLOVER", eventId: "e2", drawdownId: "e1", date: "2026-06-08", benchmarkRate: null },
      { type: "RATE", eventId: "e3", drawdownId: "e1", periodStart: "2026-06-08", benchmarkRate: "0.021" },
      { type: "REPAYMENT", eventId: "e4", drawdownId: "e1", date: "2026-06-09", principal: "5" },
      { type: "INTEREST_PAYMENT", eventId: "e5", drawdownId: "e1", periodStart: "2026-05-08", date: "2026-06-10", amount: "10" },
      { type: "REVERSAL", eventId: "e6", reversesId: "e5" },
    ]);
  });
});

describe("AC-3 detail fasilitas", () => {
  const rows = [drawn, repaid];

  it("memakai angka yang sama dengan mesin hitung", () => {
    const d = detailOf(facilityRow, rows, "2026-12-01", null);
    const { facility } = facilityFromRow(facilityRow);
    expect(d.replay).toEqual(replayBank(facility, eventsFromRows(rows), "2026-12-01"));
    const period = d.replay.drawdowns[0].periods[0];
    expect(period).toMatchObject({ benchmarkRate: "0.02", effectiveRate: "0.03500000", days: 31, interest: "1205555.5556" });
  });

  it("periode tanpa rate tampil menunggu rate dan tanpa nilai bunga", () => {
    const waiting = ev(1, { event_type: "DRAWDOWN", event_date: "2026-05-08", amount: "400000000.0000", tenor: "1M", benchmark_rate: null });
    const period = detailOf(facilityRow, [waiting], "2026-05-20", null).replay.drawdowns[0].periods[0];
    expect(period.status).toBe("WAITING_RATE");
    expect(period.interest).toBeNull();
  });

  it("menandai transaksi yang dibalik dan hanya transaksi aktif yang punya tombol Koreksi", () => {
    const d = detailOf(facilityRow, [drawn, second, cancelSecond], "2026-06-10", null);
    expect(d.events.map((e) => [e.seq, e.type, e.reversed, e.reversible])).toEqual([
      [1, "DRAWDOWN", false, true], [2, "DRAWDOWN", true, false], [3, "REVERSAL", false, false],
    ]);
  });

  it("transaksi di bulan yang sudah ditutup tidak bisa dikoreksi", () => {
    const d = detailOf(facilityRow, [drawn], "2026-06-10", "2026-05-31");
    expect(d.events[0]).toMatchObject({ reversible: false });
    expect(d.events[0].lockedReason).toMatch(/ditutup/i);
  });

  it("fasilitas DRAFT atau CLOSED tidak menerima transaksi dan tidak ditampilkan aktif", () => {
    expect(detailOf({ ...facilityRow, status: "DRAFT" }, [], "2026-06-10", null)).toMatchObject({ canRecord: false, status: "DRAFT" });
    expect(detailOf({ ...facilityRow, status: "CLOSED" }, [drawn], "2026-06-10", null)).toMatchObject({ canRecord: false });
    expect(detailOf(facilityRow, [drawn], "2026-06-10", null).events[0].reversible).toBe(true);
    expect(detailOf({ ...facilityRow, status: "DRAFT" }, [drawn], "2026-06-10", null).events[0].reversible).toBe(false);
    expect(detailOf(facilityRow, [], "2026-06-10", null)).toMatchObject({ canRecord: true });
  });
});

describe("AC-6 working paper commitment fee", () => {
  const rows = [drawn, repaid];
  const { facility, setup } = facilityFromRow(facilityRow);

  it("memakai angka mesin hitung dan menghitung setiap hari sekali", () => {
    const sheet = feeSheet(facilityRow, rows, "2026-05-31", null);
    const events = eventsFromRows(rows);
    const accrued = accruedFee(facility, setup, events, "2026-05-31");
    expect(sheet.accrued).toEqual(accrued);
    expect(sheet.segments).toEqual(feeSchedule(facility, setup, events, "2026-05-31").filter((s) => s.start >= accrued.from));
    const days = sheet.segments.reduce((sum, s) => sum + s.days, 0);
    expect(days).toBe((Date.parse("2026-05-31") - Date.parse(accrued.from)) / 86_400_000);
    for (const [i, s] of sheet.segments.entries()) if (i) expect(s.start).toBe(sheet.segments[i - 1].end);
    expect(sheet.closed).toBeNull();
  });

  it("memperingatkan bulan di luar periode fasilitas", () => {
    expect(feeSheet(facilityRow, [], "2025-12-31", null).warnings.join(" ")).toMatch(/sebelum/i);
    expect(feeSheet(facilityRow, [], "2029-01-31", null).warnings.join(" ")).toMatch(/sesudah/i);
    expect(feeSheet(facilityRow, [], "2026-05-31", null).warnings).toEqual([]);
  });

  it("menolak tanggal yang bukan akhir bulan", () => {
    expect(() => feeSheet(facilityRow, [], "2026-05-30", null)).toThrow(/akhir bulan/i);
  });

  it("snapshot memuat angka yang sama dengan yang ditampilkan", () => {
    const withBasis = facilityRow;
    const sheet = feeSheet(withBasis, rows, "2026-05-31", null);
    const snap = snapshotRow(withBasis, sheet, "u1");
    expect(snap).toMatchObject({
      facility_id: "f1", month_end: "2026-05-31", period_from: sheet.accrued.from, fee_basis: "UNDRAWN", fee_undrawn: sheet.accrued.byUndrawn,
      official_amount: sheet.accrued.byUndrawn, created_by: "u1",
    });
    expect(snap.segments).toEqual(sheet.segments);
  });

  it("tanpa dasar fee, snapshot menyimpan kedua hasil dan tanpa angka resmi", () => {
    const both = { ...facilityRow, fee_basis: null, fee_tiers: { UNDRAWN: [{ minRatio: "0", rate: "0.001" }], UTILIZATION: [{ minRatio: "0", rate: "0.002" }] } };
    const snap = snapshotRow(both, feeSheet(both, rows, "2026-05-31", null), "u1");
    expect(snap).toMatchObject({ fee_basis: null, official_amount: null });
    expect(snap.fee_undrawn).not.toBeNull();
    expect(snap.fee_utilization).not.toBeNull();
  });

  it("bulan yang berakhir di tanggal bayar fee menyimpan fee nol tanpa segmen", () => {
    const row = { ...facilityRow, fee_payment_days: ["05-31"] };
    const sheet = feeSheet(row, rows, "2026-05-31", null);
    expect(sheet.from).toBe("2026-05-31");
    expect(sheet.segments).toEqual([]);
    expect(snapshotRow(row, sheet, "u1")).toMatchObject({ official_amount: "0.0000", segments: [], period_from: "2026-05-31" });
  });

  it("menolak bulan tanpa segmen", () => {
    const sheet = feeSheet(facilityRow, rows, "2025-12-31", null);
    expect(() => snapshotRow(facilityRow, sheet, "u1")).toThrow(/segmen|periode/i);
  });

  it.each([
    ["dasar yang tabel tarifnya kosong", { fee_basis: "UTILIZATION" }],
    ["tanpa dasar dan hanya satu tabel tarif", { fee_basis: null }],
  ])("working paper menolak tabel tarif yang tidak lengkap: %s", (_name, change) => {
    expect(() => feeSheet({ ...facilityRow, ...change }, rows, "2026-05-31", null)).toThrow(/tarif/i);
  });

  it("menyertakan snapshot yang sudah ada", () => {
    const sheet = feeSheet(facilityRow, rows, "2026-05-31", { month_end: "2026-05-31", official_amount: null, fee_undrawn: "1.0000", fee_utilization: "2.0000" });
    expect(sheet.closed).toMatchObject({ month_end: "2026-05-31" });
  });
});
