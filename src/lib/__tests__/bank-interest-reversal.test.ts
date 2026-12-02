import { describe, expect, it } from "vitest";
import Decimal from "decimal.js";
import { accruedFee, feeSchedule, replayBank, type BankEvent, type BankFacility, type FeeSetup } from "@/lib/calc/bank";

const facility: BankFacility = {
  plafond: "1000000000", facilityType: "REVOLVING", start: "2026-01-01", end: "2028-12-31", margins: { "1M": "0.015" },
};
const setup: FeeSetup = {
  basis: "UNDRAWN",
  tiers: { UNDRAWN: [{ minRatio: "0.8", rate: "0.004" }, { minRatio: "0.5", rate: "0.0025" }, { minRatio: "0", rate: "0.001" }] },
  paymentDays: ["05-25"],
};

const draw: BankEvent = { type: "DRAWDOWN", eventId: "e1", id: "d1", date: "2026-05-08", amount: "200000000", tenor: "1M", benchmarkRate: "0.0225" };
const roll1: BankEvent = { type: "ROLLOVER", eventId: "e2", drawdownId: "d1", date: "2026-06-08", benchmarkRate: "0.0215" };
const roll2: BankEvent = { type: "ROLLOVER", eventId: "e3", drawdownId: "d1", date: "2026-07-08", benchmarkRate: "0.02" };
const interest1 = "645833.33";
const interest2 = "608333.33";

const pay = (over: Partial<Extract<BankEvent, { type: "INTEREST_PAYMENT" }>> = {}): BankEvent => ({
  type: "INTEREST_PAYMENT", eventId: "p1", drawdownId: "d1", periodStart: "2026-05-08", date: "2026-06-10", amount: interest1, ...over,
});
const repay = (date = "2026-08-08", eventId = "r1"): BankEvent => ({ type: "REPAYMENT", eventId, drawdownId: "d1", date, principal: "200000000" });
const reverse = (reversesId: string, eventId = `rev-${reversesId}`): BankEvent => ({ type: "REVERSAL", eventId, reversesId });

const run = (events: BankEvent[], asOf = "2026-12-31") => replayBank(facility, events, asOf);
const periods = (events: BankEvent[], asOf?: string) => run(events, asOf).drawdowns[0].periods;
const near = (actual: string | null, expected: string) =>
  expect(new Decimal(actual ?? "NaN").minus(expected).abs().toNumber()).toBeLessThanOrEqual(0.01);

describe("AC-1 pembayaran bunga saja", () => {
  it("melunasi bunga penuh periode yang sudah di-rollover", () => {
    expect(periods([draw, roll1, pay()])[0]).toMatchObject({ status: "PAID", interestPaidOn: "2026-06-10", interestOwed: null });
  });

  it("diterima tepat pada akhir periode", () => {
    expect(periods([draw, roll1, pay({ date: "2026-06-08" })])[0].interestPaidOn).toBe("2026-06-08");
  });

  it.each([
    ["sebagian", { amount: "645833" }, /bunga penuh/i],
    ["berlebih", { amount: "645834" }, /bunga penuh/i],
    ["bukan angka", { amount: "NaN" }, /bunga penuh/i],
    ["kosong", { amount: "" }, /bunga penuh/i],
    ["sebelum periode berakhir", { date: "2026-06-07" }, /sebelum periode berakhir/i],
    ["untuk periode berjalan", { periodStart: "2026-06-08", date: "2026-07-08", amount: interest2 }, /bersama pokok/i],
    ["untuk periode yang tidak ada", { periodStart: "2026-05-09" }, /tidak ada periode/i],
    ["untuk drawdown yang tidak ada", { drawdownId: "dx" }, /tidak ditemukan/i],
  ])("menolak pembayaran %s", (_label, over, message) => {
    expect(() => run([draw, roll1, pay(over)], "2026-07-08")).toThrow(message);
  });

  it("menolak periode yang belum punya rate", () => {
    const noRate: BankEvent = { ...draw, benchmarkRate: null } as BankEvent;
    expect(() => run([noRate, roll1, pay()])).toThrow(/menunggu rate/i);
  });

  it("menolak pembayaran kedua pada periode yang sama", () => {
    expect(() => run([draw, roll1, pay(), pay({ eventId: "p2", date: "2026-06-11" })])).toThrow(/sudah dibayar/i);
  });
});

describe("AC-2 bunga terhutang", () => {
  const base = [draw, roll1, roll2];

  it("tampil per periode yang di-rollover dan sebagai total; periode berjalan tidak terhutang", () => {
    const state = run(base, "2026-07-20");
    const rows = state.drawdowns[0].periods;
    near(rows[0].interestOwed, interest1);
    near(rows[1].interestOwed, interest2);
    expect(rows[2].interestOwed).toBeNull();
    near(state.interestOwed, "1254166.67");
  });

  it("tidak ditambahkan ke pokok atau ke periode berikutnya", () => {
    const state = run(base, "2026-07-20");
    expect(state.outstanding).toBe("200000000.0000");
    near(state.drawdowns[0].periods[2].interest, new Decimal("200000000").times("0.035").times(31).div(360).toString());
  });

  it("pelunasan pokok tidak menandai bunga lama sebagai lunas", () => {
    const state = run([...base, repay()]);
    expect(state.drawdowns[0].periods.map((p) => p.status)).toEqual(["MATURED", "MATURED", "PAID"]);
    near(state.interestOwed, "1254166.67");
  });

  it("drawdown yang sudah lunas tetap bisa membayar bunga lamanya", () => {
    const state = run([...base, repay(), pay({ date: "2026-08-20" })]);
    near(state.interestOwed, interest2);
  });

  it("pembayaran sesudah tanggal acuan belum dihitung", () => {
    const state = run([...base, pay({ date: "2026-08-01" })], "2026-07-20");
    near(state.drawdowns[0].periods[0].interestOwed, interest1);
    expect(state.drawdowns[0].periods[0].interestPaidOn).toBeNull();
  });

  it("periode terhutang tanpa rate menandai total belum lengkap", () => {
    const state = run([{ ...draw, benchmarkRate: null } as BankEvent, roll1], "2026-06-20");
    expect(state.drawdowns[0].periods[0]).toMatchObject({ status: "WAITING_RATE", interestOwed: null });
    expect(state.interestOwedIncomplete).toBe(true);
    expect(run(base, "2026-07-20").interestOwedIncomplete).toBe(false);
  });
});

describe("AC-3 pembalik menghapus satu transaksi dari semua hitungan", () => {
  const rateOnly: BankEvent = { type: "RATE", eventId: "t1", drawdownId: "d1", periodStart: "2026-06-08", benchmarkRate: "0.0215" };
  const noRateRoll: BankEvent = { ...roll1, benchmarkRate: null } as BankEvent;

  it.each([
    ["drawdown", [] as BankEvent[], draw, "e1"],
    ["rollover", [draw], roll1, "e2"],
    ["rate", [draw, noRateRoll], rateOnly, "t1"],
    ["pembayaran bunga", [draw, roll1], pay(), "p1"],
    ["pelunasan", [draw, roll1, roll2], repay(), "r1"],
  ])("%s", (_label, before, target, id) => {
    const events = [...before, target, reverse(id)];
    expect(run(events)).toEqual(run(before));
    expect(feeSchedule(facility, setup, events, "2026-09-30")).toEqual(feeSchedule(facility, setup, before, "2026-09-30"));
    expect(accruedFee(facility, setup, events, "2026-09-30")).toEqual(accruedFee(facility, setup, before, "2026-09-30"));
  });

  it("tidak mengubah daftar transaksi yang tercatat", () => {
    const events = [draw, reverse("e1")];
    const copy = structuredClone(events);
    run(events);
    expect(events).toEqual(copy);
  });

  it("sesudah dibalik, transaksi yang benar bisa dicatat", () => {
    const fixed: BankEvent = { ...draw, eventId: "e9", amount: "300000000" } as BankEvent;
    expect(run([draw, reverse("e1"), fixed]).outstanding).toBe("300000000.0000");
    expect(run([draw, roll1, pay(), reverse("p1"), pay({ eventId: "p2" })]).drawdowns[0].periods[0].status).toBe("PAID");
  });
});

describe("AC-4 pembalik ditolak bila ada yang bergantung", () => {
  const waiting: BankEvent = { ...roll1, benchmarkRate: null } as BankEvent;
  const rate: BankEvent = { type: "RATE", eventId: "t1", drawdownId: "d1", periodStart: "2026-06-08", benchmarkRate: "0.0215" };

  it.each([
    ["drawdown yang punya rollover", [draw, roll1], "e1"],
    ["drawdown yang punya rate", [{ ...draw, benchmarkRate: null } as BankEvent, { ...rate, periodStart: "2026-05-08" } as BankEvent], "e1"],
    ["drawdown yang punya pembayaran bunga", [draw, roll1, pay()], "e1"],
    ["drawdown yang sudah dilunasi", [draw, repay("2026-06-08")], "e1"],
    ["rollover yang diikuti rollover", [draw, roll1, roll2], "e2"],
    ["rollover yang periodenya diberi rate", [draw, waiting, rate], "e2"],
    ["rollover yang dipakai pembayaran bunga periode sebelumnya", [draw, roll1, pay()], "e2"],
    ["rollover yang diikuti pelunasan", [draw, roll1, repay("2026-07-08")], "e2"],
    ["rate yang dipakai pembayaran bunga", [draw, waiting, rate, roll2, pay({ periodStart: "2026-06-08", date: "2026-07-09", amount: interest2 })], "t1"],
    ["rate yang dipakai pelunasan", [draw, waiting, rate, repay("2026-07-08")], "t1"],
    ["pelunasan yang dananya sudah ditarik lagi", [
      draw, repay("2026-06-08"),
      { type: "DRAWDOWN", eventId: "e8", id: "d2", date: "2026-06-09", amount: "1000000000", tenor: "1M" } as BankEvent,
    ], "r1"],
  ])("%s", (_label, events, id) => {
    expect(() => run([...events, reverse(id)])).toThrow(/bergantung/i);
  });

  it("menerima bila yang bergantung sudah dibalik lebih dulu", () => {
    const state = run([draw, roll1, pay(), reverse("p1"), reverse("e2"), reverse("e1")]);
    expect(state.drawdowns).toEqual([]);
  });

  it.each([
    ["tidak dikenal", [draw, reverse("zzz")], /tidak ditemukan/i],
    ["dicatat sesudah pembaliknya", [reverse("e1"), draw], /tidak ditemukan/i],
    ["sudah dibalik", [draw, reverse("e1"), reverse("e1", "rev-again")], /sudah dibalik/i],
    ["berupa pembalik", [draw, reverse("e1"), reverse("rev-e1", "rev-2")], /pembalik tidak dapat dibalik/i],
  ])("menolak sasaran %s", (_label, events, message) => {
    expect(() => run(events)).toThrow(message);
  });

  it("menolak dua transaksi dengan penanda yang sama", () => {
    expect(() => run([draw, { ...roll1, eventId: "e1" } as BankEvent])).toThrow(/penanda/i);
  });
});

describe("AC-3 pembalik tetap berlaku sesudah ketentuan fasilitas berubah", () => {
  const big: BankEvent = { ...draw, eventId: "b1", amount: "800000000" } as BankEvent;
  const small: BankEvent = { type: "DRAWDOWN", eventId: "b2", id: "d2", date: "2026-05-09", amount: "100000000", tenor: "1M", benchmarkRate: "0.02" };
  const cancelled = [big, small, reverse("b2"), reverse("b1")];

  it.each([
    ["plafon diturunkan", { plafond: "500000000" }],
    ["tanggal mulai digeser", { start: "2026-06-01" }],
    ["margin tenor dihapus", { margins: { "3M": "0.02" } }],
  ])("transaksi yang sudah dibalik tidak menggagalkan hitungan setelah %s", (_label, change) => {
    const changed = { ...facility, ...change };
    expect(replayBank(changed, cancelled, "2026-12-31")).toEqual(replayBank(changed, [], "2026-12-31"));
    expect(feeSchedule(changed, setup, cancelled, "2026-09-30")).toEqual(feeSchedule(changed, setup, [], "2026-09-30"));
  });

  it("tetap menolak bila hasil akhirnya melanggar ketentuan sekarang", () => {
    expect(() => replayBank({ ...facility, plafond: "500000000" }, [big, small, reverse("b2")], "2026-12-31")).toThrow(/undrawn/i);
  });

  it("tetap menolak pembalik yang membuat transaksi sah menjadi tidak sah", () => {
    const events: BankEvent[] = [
      draw, repay("2026-06-08"),
      { type: "DRAWDOWN", eventId: "e8", id: "d2", date: "2026-06-09", amount: "1000000000", tenor: "1M" }, reverse("r1"),
    ];
    expect(() => run(events)).toThrow(/bergantung/i);
  });
});
