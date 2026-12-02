import { describe, expect, it } from "vitest";
import type { EventRow, FacilityRow } from "@/lib/data/bank-cash";
import {
  bankDueItems, bankSummary, feeRecapRows, summaryReportRows, type CashInput, type FeeMonthJoined,
} from "@/lib/data/bank-cash-overview";

const base = {
  currency_code: "IDR", facility_type: "REVOLVING", plafond_amount: "1000000000.0000", start_date: "2026-01-01", end_date: "2028-12-31",
  margin_1m: "0.01500000", margin_3m: null, margin_6m: null, fee_basis: "UNDRAWN", fee_tiers: { UNDRAWN: [{ minRatio: "0", rate: "0.001" }] },
  fee_payment_days: ["05-25"], status: "ACTIVE", bank: { name: "Bank A" },
};
const facility = (id: string, over: Partial<FacilityRow> = {}): FacilityRow => ({ id, agreement_number: `AG-${id}`, ...base, ...over }) as FacilityRow;
const ev = (id: string, seq: number, extra: Partial<EventRow>): EventRow =>
  ({ id, seq, drawdown_id: null, amount: null, tenor: null, benchmark_rate: null, period_start: null, reverses_event_id: null, ...extra }) as EventRow;

const drawn = ev("e1", 1, { event_type: "DRAWDOWN", event_date: "2026-05-08", amount: "400000000.0000", tenor: "1M", benchmark_rate: "0.02000000" });
const noRate = ev("e2", 2, { event_type: "DRAWDOWN", event_date: "2026-06-09", amount: "200000000.0000", tenor: "1M", benchmark_rate: null });
const asOf = "2026-06-10";
const input = (id: string, events: EventRow[], over: Partial<FacilityRow> = {}): CashInput => ({ row: facility(id, over), events });

describe("AC-1 ringkasan bank di Dashboard", () => {
  it("menjumlah outstanding dan undrawn fasilitas aktif, lalu menghitung periode tanpa rate termasuk periode otomatis", () => {
    const s = bankSummary([input("f1", [drawn, noRate])], asOf, "IDR");
    expect(s).toMatchObject({ count: 1, outstanding: "600000000.0000", undrawn: "400000000.0000", waitingRate: 2 });
  });

  it("jatuh tempo terdekat memuat pokok ditambah bunga bila rate diketahui", () => {
    const s = bankSummary([input("f1", [drawn])], "2026-06-05", "IDR");
    expect(s.next).toEqual({ date: "2026-06-08", amount: "401205555.5556", name: "Bank A", facilityId: "f1" });
  });

  it("drawdown yang lewat jatuh tempo tanpa pelunasan memunculkan bunga terhutang sebagai yang terdekat dan satu periode otomatis menunggu rate", () => {
    const s = bankSummary([input("f1", [drawn])], asOf, "IDR");
    expect(s).toMatchObject({ outstanding: "400000000.0000", waitingRate: 1 });
    expect(s.next).toEqual({ date: "2026-06-08", amount: "1205555.5556", name: "Bank A", facilityId: "f1" });
  });

  it("drawdown yang sudah dibalik atau dilunasi tidak dihitung", () => {
    const reversed = ev("e3", 3, { event_type: "REVERSAL", event_date: "2026-06-09", reverses_event_id: "e2" });
    const repaid = ev("e4", 4, { event_type: "REPAYMENT", event_date: "2026-06-08", drawdown_id: "e1", amount: "400000000.0000" });
    expect(bankSummary([input("f1", [drawn, noRate, reversed])], asOf, "IDR").outstanding).toBe("400000000.0000");
    const s = bankSummary([input("f1", [drawn, repaid])], asOf, "IDR");
    expect(s.outstanding).toBe("0.0000");
    expect(s.next).toBeNull();
  });

  it("fasilitas DRAFT, CLOSED, berakhir, dan mata uang lain tidak ikut dijumlah", () => {
    const inputs = [
      input("f1", [drawn]),
      input("draft", [], { status: "DRAFT" }),
      input("closed", [drawn], { status: "CLOSED" }),
      input("ended", [], { end_date: "2026-05-31" }),
      input("usd", [ev("u1", 1, { event_type: "DRAWDOWN", event_date: "2026-05-08", amount: "1000.0000", tenor: "1M", benchmark_rate: "0.02" })], { currency_code: "USD", plafond_amount: "5000.0000" }),
    ];
    expect(bankSummary(inputs, asOf, "IDR")).toMatchObject({ count: 1, outstanding: "400000000.0000" });
    expect(bankSummary(inputs, asOf, "USD")).toMatchObject({ count: 1, outstanding: "1000.0000", undrawn: "4000.0000" });
  });

  it("fasilitas aktif yang sudah lewat akhir tetapi masih punya drawdown terbuka tetap dihitung", () => {
    const s = bankSummary([input("late", [drawn], { end_date: "2026-05-31" })], asOf, "IDR");
    expect(s).toMatchObject({ count: 1, outstanding: "400000000.0000" });
    expect(s.next).toMatchObject({ date: "2026-06-08" });
  });

  it("fasilitas aktif yang sudah lewat akhir dan lunas tidak dihitung", () => {
    const repaid = ev("e4", 4, { event_type: "REPAYMENT", event_date: "2026-06-08", drawdown_id: "e1", amount: "400000000.0000" });
    expect(bankSummary([input("late", [drawn, repaid], { end_date: "2026-05-31" })], asOf, "IDR").count).toBe(0);
  });

  it("fasilitas yang akhirnya diperpanjang amandemen tetap dihitung dan memakai tanggal akhir yang berlaku", () => {
    const extended: CashInput = {
      row: { ...facility("ext", { end_date: "2026-06-30" }), amendments: [{ id: "a1", amendment_no: 1, effective_from: "2026-05-01", amendment_types: ["END_DATE"], new_plafond: null, new_end_date: "2028-12-31", new_margin_1m: null, new_margin_3m: null, new_margin_6m: null, borrowing_approval_ok: true, boc_approval_ok: true }] },
      events: [],
    };
    expect(bankSummary([extended], "2026-09-01", "IDR")).toMatchObject({ count: 1, undrawn: "1000000000.0000" });
    expect(bankDueItems([extended], "2026-09-01").find((i) => i.kind === "FACILITY_END")).toMatchObject({ due: "2028-12-31", days: 852 });
  });

  it("fasilitas tanpa drawdown tidak merusak ringkasan", () => {
    expect(bankSummary([input("f1", [])], asOf, "IDR")).toMatchObject({ count: 1, outstanding: "0.0000", undrawn: "1000000000.0000", waitingRate: 0, next: null });
  });

  it("tidak ada fasilitas berarti ringkasan kosong", () => {
    expect(bankSummary([], asOf, "IDR")).toEqual({ count: 0, outstanding: "0.0000", undrawn: "0.0000", waitingRate: 0, next: null });
  });
});

describe("AC-2 daftar jatuh tempo bank cash", () => {
  it("memuat akhir periode drawdown terbuka dengan bunga dan pokok, dan akhir fasilitas", () => {
    const items = bankDueItems([input("f1", [drawn])], "2026-06-05");
    expect(items).toContainEqual(expect.objectContaining({
      kind: "PERIOD_END", facilityId: "f1", drawdownId: "e1", due: "2026-06-08", days: 3, principal: "400000000.0000", interest: "1205555.5556", amount: "401205555.5556", waitingRate: false,
    }));
    expect(items).toContainEqual(expect.objectContaining({ kind: "FACILITY_END", due: "2028-12-31", principal: "400000000.0000" }));
  });

  it("periode yang terlewat menjadi bunga terhutang terlambat dan periode otomatis menunggu rate", () => {
    const items = bankDueItems([input("f1", [drawn])], asOf);
    expect(items).toContainEqual(expect.objectContaining({ kind: "OWED_INTEREST", due: "2026-06-08", days: -2, interest: "1205555.5556", amount: "1205555.5556", waitingRate: false }));
    expect(items).toContainEqual(expect.objectContaining({ kind: "PERIOD_END", due: "2026-07-08", days: 28, interest: null, amount: null, waitingRate: true }));
    expect(items.filter((i) => i.kind === "PERIOD_END" && i.due === "2026-06-08")).toEqual([]);
  });

  it("periode tanpa rate tampil tanpa nilai", () => {
    const item = bankDueItems([input("f1", [noRate])], asOf).find((i) => i.kind === "PERIOD_END")!;
    expect(item).toMatchObject({ waitingRate: true, interest: null, amount: null, due: "2026-07-09" });
  });

  it("drawdown yang sudah dilunasi tidak ditagih lagi", () => {
    const repaid = ev("e4", 4, { event_type: "REPAYMENT", event_date: "2026-06-08", drawdown_id: "e1", amount: "400000000.0000" });
    expect(bankDueItems([input("f1", [drawn, repaid])], asOf).filter((i) => i.kind === "PERIOD_END")).toEqual([]);
  });

  it("bunga periode rollover yang belum dibayar tampil sekali, dan hilang setelah dibayar", () => {
    const rolled = ev("e5", 2, { event_type: "ROLLOVER", event_date: "2026-06-08", drawdown_id: "e1", benchmark_rate: "0.02100000" });
    const paid = ev("e6", 3, { event_type: "INTEREST_PAYMENT", event_date: "2026-06-09", drawdown_id: "e1", period_start: "2026-05-08", amount: "1205555.5556" });
    const owed = bankDueItems([input("f1", [drawn, rolled])], asOf).filter((i) => i.kind === "OWED_INTEREST");
    expect(owed).toHaveLength(1);
    expect(owed[0]).toMatchObject({ interest: "1205555.5556", due: "2026-06-08" });
    expect(bankDueItems([input("f1", [drawn, rolled, paid])], asOf).filter((i) => i.kind === "OWED_INTEREST")).toEqual([]);
  });

  it("fasilitas yang sudah lewat akhir tetap tampil sebagai terlambat bila masih ada outstanding", () => {
    const end = bankDueItems([input("late", [drawn], { end_date: "2026-05-31" })], asOf).find((i) => i.kind === "FACILITY_END")!;
    expect(end).toMatchObject({ due: "2026-05-31", days: -10, principal: "400000000.0000" });
  });

  it("fasilitas yang akhirnya sudah lewat tidak tampil sebagai akan datang", () => {
    const items = bankDueItems([input("f1", [], { end_date: "2026-05-31" })], asOf);
    expect(items.filter((i) => i.kind === "FACILITY_END")).toEqual([]);
  });

  it("fasilitas DRAFT tidak tampil", () => {
    expect(bankDueItems([input("draft", [drawn], { status: "DRAFT" })], asOf)).toEqual([]);
  });

  it("setiap baris memuat nama bank, perjanjian, mata uang, dan kunci unik", () => {
    const items = bankDueItems([input("f1", [drawn, noRate])], asOf);
    expect(new Set(items.map((i) => i.key)).size).toBe(items.length);
    expect(items.every((i) => i.bank === "Bank A" && i.agreement === "AG-f1" && i.currency === "IDR")).toBe(true);
  });
});

describe("AC-3 laporan Summary Bank dan rekap commitment fee", () => {
  const snapshot = (over: Partial<FeeMonthJoined> = {}): FeeMonthJoined => ({
    facility_id: "f1", month_end: "2026-05-31", fee_undrawn: "100.0000", fee_utilization: "50.0000", official_amount: null, adjustment_amount: "0.0000",
    bank_cash_facility: { agreement_number: "AG-f1", currency_code: "IDR", is_deleted: false, bank: { name: "Bank A" } }, ...over,
  });

  it("ringkasan per fasilitas sama dengan angka layar fasilitas dan memuat fee bulan tertutup terakhir", () => {
    const rows = summaryReportRows([input("f1", [drawn, noRate])], [snapshot(), snapshot({ month_end: "2026-04-30", fee_undrawn: "70.0000" })], asOf, "IDR");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      bank: "Bank A", agreement: "AG-f1", ccy: "IDR", plafond: "1000000000.0000", outstanding: "600000000.0000", undrawn: "400000000.0000", util: "60.00",
      feeMonth: "2026-05-31", feeUndrawn: "100.0000", feeUtilization: "50.0000", nextDue: "2026-06-08",
    });
  });

  it("fasilitas tanpa bulan tertutup memberi kolom fee kosong, bukan galat", () => {
    const rows = summaryReportRows([input("f1", [])], [], asOf, "IDR");
    expect(rows[0]).toMatchObject({ feeMonth: "", feeUndrawn: "", feeUtilization: "", feeOfficial: "", nextDue: "" });
  });

  it("hanya satu mata uang, dan fasilitas DRAFT tidak masuk", () => {
    const rows = summaryReportRows([input("f1", []), input("draft", [], { status: "DRAFT" }), input("usd", [], { currency_code: "USD" })], [], asOf, "IDR");
    expect(rows.map((r) => r.agreement)).toEqual(["AG-f1"]);
  });

  it("rekap fee memuat snapshot sesuai mata uang dan rentang bulan, dan membuang fasilitas yang dihapus", () => {
    const months = [
      snapshot(),
      snapshot({ month_end: "2026-04-30" }),
      snapshot({ facility_id: "usd", bank_cash_facility: { agreement_number: "AG-usd", currency_code: "USD", is_deleted: false, bank: { name: "Bank A" } } }),
      snapshot({ facility_id: "gone", bank_cash_facility: { agreement_number: "AG-gone", currency_code: "IDR", is_deleted: true, bank: { name: "Bank A" } } }),
    ];
    const rows = feeRecapRows(months, { ccy: "IDR", from: "2026-05-01", to: "2026-05-31" });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ agreement: "AG-f1", month: "2026-05-31", feeUndrawn: "100.0000", feeUtilization: "50.0000", official: "", adjustment: "0.0000" });
  });

  it("rekap fee menampilkan jumlah resmi bila dasar fee sudah ditetapkan", () => {
    const rows = feeRecapRows([snapshot({ official_amount: "100.0000" })], { ccy: "IDR" });
    expect(rows[0].official).toBe("100.0000");
  });
});
