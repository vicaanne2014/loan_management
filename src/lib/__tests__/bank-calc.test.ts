import { describe, expect, it } from "vitest";
import Decimal from "decimal.js";
import {
  accruedFee, bankInterest, feeForPeriod, feeSchedule, replayBank,
  type BankEvent, type BankFacility, type FeeSetup,
} from "@/lib/calc/bank";

const facility: BankFacility = {
  plafond: "1000000000", facilityType: "REVOLVING", start: "2026-01-01", end: "2028-12-31", margins: { "1M": "0.015", "3M": "0.0175" },
};

const tiers: FeeSetup["tiers"] = {
  UNDRAWN: [{ minRatio: "0.8", rate: "0.004" }, { minRatio: "0.5", rate: "0.0025" }, { minRatio: "0", rate: "0.001" }],
  UTILIZATION: [{ minRatio: "0.8", rate: "0.001" }, { minRatio: "0.5", rate: "0.0025" }, { minRatio: "0", rate: "0.004" }],
};
const setup = (basis: FeeSetup["basis"]): FeeSetup => ({ basis, tiers, paymentDays: ["05-25", "11-25"] });

const workbook: BankEvent[] = [
  { type: "DRAWDOWN", id: "d1", date: "2026-05-08", amount: "200000000", tenor: "1M", benchmarkRate: "0.0225" },
  { type: "ROLLOVER", drawdownId: "d1", date: "2026-06-08", benchmarkRate: "0.0215" },
  { type: "DRAWDOWN", id: "d2", date: "2026-06-16", amount: "500000000", tenor: "1M", benchmarkRate: "0.02" },
];

const near = (actual: string | null | undefined, expected: string) =>
  expect(new Decimal(actual ?? "NaN").minus(expected).abs().toNumber()).toBeLessThanOrEqual(0.01);

const sumBetween = (rows: { start: string; end: string; byUndrawn: { fee: string } | null }[], from: string, to: string) =>
  rows.filter((r) => r.start >= from && r.end <= to).reduce((a, r) => a.plus(r.byUndrawn!.fee), new Decimal(0)).toString();

describe("AC-1 bunga bank", () => {
  const base = { principal: "200000000", margins: facility.margins, tenor: "1M" as const, start: "2026-05-08", end: "2026-06-08" };

  it("cocok dengan baris 12 sampai 14 dan tanpa WHT", () => {
    const periods = replayBank(facility, workbook, "2026-06-30").drawdowns.flatMap((d) => d.periods);
    const principals = ["200000000", "200000000", "500000000"];
    expect(periods.map((p) => p.days)).toEqual([31, 30, 30]);
    ["645833.33", "608333.33", "1458333.33"].forEach((v, i) => near(periods[i].interest, v));
    periods.forEach((p, i) => near(p.total, new Decimal(principals[i]).plus(p.interest!).toString()));
  });

  it("memakai margin tenor yang dipilih", () => {
    expect(bankInterest({ ...base, benchmarkRate: "0.0225" }).effectiveRate).toBe("0.03750000");
    expect(bankInterest({ ...base, tenor: "3M", benchmarkRate: "0.0225" }).effectiveRate).toBe("0.04000000");
  });

  it.each([null, ""])("rate kosong (%s) tidak menjadi bunga nol", (benchmarkRate) => {
    expect(bankInterest({ ...base, benchmarkRate })).toMatchObject({ interest: null, total: null, effectiveRate: null });
  });

  it("menolak tenor tanpa margin", () => {
    expect(() => bankInterest({ ...base, tenor: "6M", benchmarkRate: "0.02" })).toThrow(/margin/i);
  });
});

describe("AC-2 tarif commitment fee", () => {
  it("300 juta undrawn dari 1 miliar selama 30 hari: 25.000 dan 62.500", () => {
    const r = feeForPeriod(setup(null), "1000000000", "300000000", 30);
    near(r.byUndrawn?.fee, "25000");
    near(r.byUtilization?.fee, "62500");
    expect(r.official).toBeNull();
  });

  it.each([
    ["800000000", "0.004", "0.004"], ["799999999", "0.0025", "0.004"], ["500000000", "0.0025", "0.0025"],
    ["499999999", "0.001", "0.0025"], ["200000000", "0.001", "0.001"],
  ])("batas tingkat pada undrawn %s", (undrawn, byUndrawn, byUtilization) => {
    const r = feeForPeriod(setup(null), "1000000000", undrawn, 30);
    expect([r.byUndrawn?.rate, r.byUtilization?.rate]).toEqual([byUndrawn, byUtilization]);
  });

  it("dasar yang ditetapkan memberi angka resmi dari dasar itu", () => {
    near(feeForPeriod(setup("UTILIZATION"), "1000000000", "300000000", 30).official, "62500");
    near(feeForPeriod(setup("UNDRAWN"), "1000000000", "300000000", 30).official, "25000");
  });

  it("tarif dibaca dari tabel fasilitas", () => {
    const flat: FeeSetup = { basis: "UNDRAWN", tiers: { UNDRAWN: [{ minRatio: "0", rate: "0.01" }] }, paymentDays: [] };
    near(feeForPeriod(flat, "1000", "360", 36).official, "0.36");
  });

  it.each([
    ["kosong", []],
    ["tidak berurutan", [{ minRatio: "0", rate: "0.001" }, { minRatio: "0.5", rate: "0.002" }]],
    ["tanpa tingkat nol", [{ minRatio: "0.5", rate: "0.002" }]],
    ["dengan tarif NaN", [{ minRatio: "0", rate: "NaN" }]],
    ["dengan ambang NaN", [{ minRatio: "NaN", rate: "0.001" }, { minRatio: "0", rate: "0.001" }]],
  ])("menolak tabel tarif %s", (_label, table) => {
    expect(() => feeForPeriod({ basis: "UNDRAWN", tiers: { UNDRAWN: table }, paymentDays: [] }, "1000", "100", 1)).toThrow(/tarif/i);
  });

  it("menolak dasar belum ditetapkan bila salah satu tabel tidak ada", () => {
    expect(() => feeForPeriod({ basis: null, tiers: { UNDRAWN: tiers.UNDRAWN }, paymentDays: [] }, "1000", "100", 1)).toThrow(/tarif/i);
  });
});

describe("AC-3 segmen commitment fee", () => {
  const rows = () => feeSchedule(facility, setup(null), workbook, "2026-06-30");

  it("cocok dengan baris 22, 23, dan 25; baris 24 menjadi 195.555,56", () => {
    near(sumBetween(rows(), "2026-01-01", "2026-05-08"), "1411111.11");
    near(sumBetween(rows(), "2026-05-08", "2026-05-25"), "151111.11");
    near(sumBetween(rows(), "2026-05-25", "2026-06-16"), "195555.56");
    near(sumBetween(rows(), "2026-06-16", "2026-06-30"), "11666.67");
  });

  it("tidak ada hari ganda atau hilang, dan terpotong di akhir bulan serta tanggal bayar", () => {
    const r = rows();
    r.slice(1).forEach((s, i) => expect(s.start).toBe(r[i].end));
    expect(r.reduce((a, s) => a + s.days, 0)).toBe(180);
    ["2026-01-31", "2026-02-28", "2026-05-25", "2026-05-31"].forEach((d) => expect(r.map((s) => s.start)).toContain(d));
  });

  it("pemotongan akhir bulan tidak mengubah total", () => {
    near(sumBetween(rows(), "2026-01-01", "2026-05-08"), new Decimal("1000000000").times("0.004").times(127).div(360).toString());
  });

  it("drawdown baru mengubah undrawn mulai tanggalnya", () => {
    const r = rows();
    expect(r.find((s) => s.end === "2026-06-16")?.undrawn).toBe("800000000.0000");
    expect(r.find((s) => s.start === "2026-06-16")?.undrawn).toBe("300000000.0000");
  });

  it.each([["REVOLVING", "1000000000.0000"], ["TERM_LOAN", "800000000.0000"]] as const)("pelunasan pada %s", (facilityType, after) => {
    const events: BankEvent[] = [workbook[0], { type: "REPAYMENT", drawdownId: "d1", date: "2026-06-08", principal: "200000000" }];
    const r = feeSchedule({ ...facility, facilityType }, setup(null), events, "2026-06-30");
    expect(r.find((s) => s.start === "2026-06-08")?.undrawn).toBe(after);
  });
});

describe("AC-4 accrued akhir bulan", () => {
  it("30 Juni 2026 dengan dasar undrawn = 207.222,22", () => {
    const a = accruedFee(facility, setup("UNDRAWN"), workbook, "2026-06-30");
    expect(a.from).toBe("2026-05-25");
    near(a.official, "207222.22");
  });

  it("dasar belum ditetapkan tidak memberi angka resmi", () => {
    const a = accruedFee(facility, setup(null), workbook, "2026-06-30");
    near(a.byUndrawn, "207222.22");
    expect(a.official).toBeNull();
    expect(a.byUtilization).not.toBeNull();
  });

  it("tanggal bayar tepat di akhir bulan tidak dihitung dua kali", () => {
    const monthly: FeeSetup = { basis: "UNDRAWN", tiers, paymentDays: ["05-31"] };
    near(accruedFee(facility, monthly, [], "2026-05-31").official, "0");
    near(accruedFee(facility, monthly, [], "2026-06-30").official, new Decimal("1000000000").times("0.004").times(30).div(360).toString());
  });

  it("menolak tanggal yang bukan akhir bulan", () => {
    expect(() => accruedFee(facility, setup(null), [], "2026-06-29")).toThrow(/akhir bulan/i);
  });
});

describe("AC-5 aturan transaksi", () => {
  const draw: BankEvent = workbook[0];
  const run = (events: BankEvent[], f: BankFacility = facility, asOf = "2026-06-30") => replayBank(f, events, asOf);
  const repay = (date: string, principal = "200000000"): BankEvent => ({ type: "REPAYMENT", drawdownId: "d1", date, principal });
  const extra = (over: Partial<Extract<BankEvent, { type: "DRAWDOWN" }>>): BankEvent => ({
    type: "DRAWDOWN", id: "d9", date: "2026-05-09", amount: "1", tenor: "1M", ...over,
  });

  it("menolak drawdown melebihi undrawn, termasuk yang disisipkan mundur", () => {
    expect(() => run([draw, extra({ amount: "800000001" })])).toThrow(/undrawn/i);
    expect(() => run([draw, extra({ date: "2026-02-01", amount: "900000000" })])).toThrow(/undrawn/i);
  });

  it.each([
    ["tenor tanpa margin", { tenor: "6M" as const }, /margin/i],
    ["nilai nol", { amount: "0" }, /lebih dari 0/i],
    ["sebelum periode fasilitas", { date: "2025-12-31" }, /periode fasilitas/i],
    ["sesudah periode fasilitas", { date: "2029-01-01" }, /periode fasilitas/i],
  ])("menolak drawdown %s", (_label, over, message) => {
    expect(() => run([extra(over)])).toThrow(message);
  });

  it("rollover memakai tenor sama dan bunga hanya atas pokok", () => {
    const [first, second] = run(workbook.slice(0, 2)).drawdowns[0].periods;
    expect(second.start).toBe(first.end);
    near(second.interest, new Decimal("200000000").times("0.0365").times(30).div(360).toString());
  });

  it("rollover harus mulai pada akhir periode terakhir", () => {
    expect(() => run([draw, { type: "ROLLOVER", drawdownId: "d1", date: "2026-06-09" }])).toThrow(/akhir periode/i);
  });

  it.each([
    ["sebagian", repay("2026-06-08", "100000000"), /pokok penuh/i],
    ["berlebih", repay("2026-06-08", "200000001"), /pokok penuh/i],
    ["lebih awal", repay("2026-06-07"), /jatuh tempo/i],
  ])("menolak pelunasan %s", (_label, event, message) => {
    expect(() => run([draw, event])).toThrow(message);
  });

  it("menerima pelunasan pokok penuh pada jatuh tempo", () => {
    const s = run([draw, repay("2026-06-08")]);
    expect(s.outstanding).toBe("0.0000");
    expect(s.drawdowns[0]).toMatchObject({ repaidOn: "2026-06-08" });
    expect(s.drawdowns[0].periods[0].status).toBe("PAID");
  });

  it.each([
    ["dilunasi lagi", repay("2026-07-08")],
    ["di-rollover", { type: "ROLLOVER", drawdownId: "d1", date: "2026-06-08" } as BankEvent],
  ])("drawdown lunas tidak bisa %s", (_label, event) => {
    expect(() => run([draw, repay("2026-06-08"), event])).toThrow(/sudah lunas/i);
  });

  it("term loan tidak bisa menarik ulang dana yang dilunasi, revolving bisa", () => {
    const all = extra({ date: "2026-06-08", amount: "1000000000" });
    expect(() => run([draw, repay("2026-06-08"), all], { ...facility, facilityType: "TERM_LOAN" })).toThrow(/undrawn/i);
    expect(run([draw, repay("2026-06-08"), all]).undrawn).toBe("0.0000");
  });

  it("periode tanpa rate berstatus menunggu rate, lalu terisi lewat RATE", () => {
    const waiting: BankEvent[] = [draw, { type: "ROLLOVER", drawdownId: "d1", date: "2026-06-08" }];
    expect(run(waiting).drawdowns[0].periods[1]).toMatchObject({ status: "WAITING_RATE", interest: null });
    const filled = run([...waiting, { type: "RATE", drawdownId: "d1", periodStart: "2026-06-08", benchmarkRate: "0.0215" }]);
    near(filled.drawdowns[0].periods[1].interest, "608333.33");
  });

  it("menolak rate untuk periode yang tidak ada atau yang sudah punya rate", () => {
    expect(() => run([draw, { type: "RATE", drawdownId: "d1", periodStart: "2026-06-09", benchmarkRate: "0.02" }])).toThrow(/tidak ada periode/i);
    expect(() => run([draw, { type: "RATE", drawdownId: "d1", periodStart: "2026-05-08", benchmarkRate: "0.02" }])).toThrow(/sudah punya rate/i);
  });

  it("menolak pelunasan selama periode berjalan belum punya rate", () => {
    const noRate = extra({ id: "d1", date: "2026-05-08", amount: "200000000" });
    expect(() => run([noRate, repay("2026-06-08")])).toThrow(/menunggu rate/i);
  });

  it.each(["", null])("RATE kosong (%s) ditolak dan periode tetap menunggu rate", (benchmarkRate) => {
    const noRate = extra({ id: "d1", date: "2026-05-08", amount: "200000000" });
    const empty = { type: "RATE", drawdownId: "d1", periodStart: "2026-05-08", benchmarkRate } as unknown as BankEvent;
    expect(() => run([noRate, empty])).toThrow(/wajib diisi/i);
    expect(run([noRate]).drawdowns[0].periods[0].status).toBe("WAITING_RATE");
  });

  it.each(["NaN", "Infinity", "-0.01", "2.25", "abc"])("menolak rate %s pada drawdown, rollover, dan RATE", (rate) => {
    expect(() => run([extra({ benchmarkRate: rate })])).toThrow(/rate acuan/i);
    expect(() => run([draw, { type: "ROLLOVER", drawdownId: "d1", date: "2026-06-08", benchmarkRate: rate }])).toThrow(/rate acuan/i);
    const noRate = extra({ id: "d1", date: "2026-05-08", amount: "200000000" });
    expect(() => run([noRate, { type: "RATE", drawdownId: "d1", periodStart: "2026-05-08", benchmarkRate: rate }])).toThrow(/rate acuan/i);
  });

  it("tanggal acuan sebelum pelunasan: pokok masih terutang dan periode belum lunas", () => {
    const s = run([draw, repay("2026-06-08")], facility, "2026-05-20");
    expect(s).toMatchObject({ outstanding: "200000000.0000", undrawn: "800000000.0000" });
    expect(s.drawdowns[0]).toMatchObject({ repaidOn: null });
    expect(s.drawdowns[0].periods[0].status).toBe("ACTIVE");
  });

  it("tanggal acuan tidak memuat drawdown dan rollover yang belum terjadi", () => {
    const s = run(workbook, facility, "2026-06-07");
    expect(s.drawdowns.map((d) => d.id)).toEqual(["d1"]);
    expect(s.drawdowns[0].periods).toHaveLength(1);
    expect(s.outstanding).toBe("200000000.0000");
  });

  it("transaksi sesudah tanggal acuan tetap divalidasi", () => {
    expect(() => run([draw, repay("2026-06-08", "1")], facility, "2026-05-20")).toThrow(/pokok penuh/i);
  });

  it("pelunasan sesudah jatuh tempo memakai periode otomatis yang butuh rate dan tidak lagi membuang bunga hari terlambat", () => {
    expect(() => run([draw, repay("2026-08-08")], facility, "2026-08-31")).toThrow(/menunggu rate/i);
    const rate: BankEvent = { type: "RATE", drawdownId: "d1", periodStart: "2026-07-08", benchmarkRate: "0.0215" };
    const late = run([draw, rate, repay("2026-08-08")], facility, "2026-08-31").drawdowns[0].periods.at(-1)!;
    expect(late).toMatchObject({ automatic: true, start: "2026-07-08", end: "2026-08-08", status: "PAID" });
    expect(late.warnings).toEqual([]);
    expect(run([draw, repay("2026-06-08")]).drawdowns[0].periods[0].warnings).toEqual([]);
  });

  it("rollover melewati akhir fasilitas tetap terbentuk dengan peringatan", () => {
    const periods = run(workbook.slice(0, 2), { ...facility, end: "2026-06-30" }).drawdowns[0].periods;
    expect(periods).toHaveLength(2);
    expect(periods[1].warnings.join(" ")).toMatch(/akhir fasilitas/);
    expect(periods[0].warnings).toEqual([]);
  });

  it("status aktif dan jatuh tempo mengikuti tanggal acuan", () => {
    expect(run([draw], facility, "2026-06-08").drawdowns[0].periods[0].status).toBe("ACTIVE");
    expect(run([draw], facility, "2026-06-09").drawdowns[0].periods[0].status).toBe("MATURED");
  });
});
