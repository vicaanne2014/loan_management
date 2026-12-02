import { describe, expect, it } from "vitest";
import { accruedFee, checkAmendment, feeSchedule, replayBank, type BankEvent, type BankFacility, type FeeSetup } from "@/lib/calc/bank";

const facility: BankFacility = {
  plafond: "1000000000", facilityType: "REVOLVING", start: "2026-01-01", end: "2028-12-31", margins: { "1M": "0.015", "3M": "0.02" },
};
const draw: BankEvent = { type: "DRAWDOWN", id: "d1", eventId: "d1", date: "2026-05-08", amount: "400000000", tenor: "1M", benchmarkRate: "0.02" };
const rate = (periodStart: string, benchmarkRate: string, n = 1): BankEvent => ({ type: "RATE", eventId: `rate${n}`, drawdownId: "d1", periodStart, benchmarkRate });
const repay = (date: string): BankEvent => ({ type: "REPAYMENT", eventId: "p1", drawdownId: "d1", date, principal: "400000000" });
const periods = (events: BankEvent[], asOf: string, f: BankFacility = facility) => replayBank(f, events, asOf).drawdowns[0].periods;
const starts = (events: BankEvent[], asOf: string) => periods(events, asOf).map((p) => [p.start, p.end, p.automatic]);

describe("AC-1 rollover otomatis", () => {
  it("tidak membentuk periode selama jatuh tempo belum terlewati, termasuk pada hari jatuh tempo", () => {
    expect(starts([draw], "2026-06-07")).toEqual([["2026-05-08", "2026-06-08", false]]);
    expect(starts([draw], "2026-06-08")).toEqual([["2026-05-08", "2026-06-08", false]]);
  });

  it("membentuk satu periode otomatis sehari sesudah jatuh tempo, menunggu rate, dan bunga lama tetap terhutang", () => {
    const view = replayBank(facility, [draw], "2026-06-09");
    expect(view.drawdowns[0].periods).toHaveLength(2);
    expect(view.drawdowns[0].periods[1]).toMatchObject({
      start: "2026-06-08", end: "2026-07-08", automatic: true, status: "WAITING_RATE", benchmarkRate: null, interest: null, days: 30,
    });
    expect(view.drawdowns[0].periods[0]).toMatchObject({ automatic: false, interest: "1205555.5556", owes: true, interestOwed: "1205555.5556" });
    expect(view.outstanding).toBe("400000000.0000");
    expect(view.interestOwed).toBe("1205555.5556");
    expect(view.interestOwedIncomplete).toBe(false);
  });

  it("membentuk beberapa periode otomatis berurutan dengan tenor yang sama untuk beberapa periode terlewat", () => {
    expect(starts([draw], "2026-08-20")).toEqual([
      ["2026-05-08", "2026-06-08", false], ["2026-06-08", "2026-07-08", true], ["2026-07-08", "2026-08-08", true], ["2026-08-08", "2026-09-08", true],
    ]);
  });

  it("pokok saja yang menjadi dasar periode baru, bunga lama tidak dibungakan", () => {
    const view = replayBank(facility, [draw, rate("2026-06-08", "0.021")], "2026-06-20");
    expect(view.drawdowns[0].periods[1]).toMatchObject({ interest: "1200000.0000", effectiveRate: "0.03600000", total: "401200000.0000" });
  });

  it("rate bisa diisi untuk periode otomatis dan tidak ada rate yang dikarang", () => {
    const withRate = periods([draw, rate("2026-06-08", "0.021")], "2026-07-20");
    expect(withRate.map((p) => [p.status, p.benchmarkRate])).toEqual([["MATURED", "0.02"], ["MATURED", "0.021"], ["WAITING_RATE", null]]);
  });

  it("rollover manual pada tanggal yang sama memberi periode yang sama dengan yang otomatis", () => {
    const manual = periods([draw, { type: "ROLLOVER", eventId: "r1", drawdownId: "d1", date: "2026-06-08", benchmarkRate: "0.021" }], "2026-06-20");
    const automatic = periods([draw, rate("2026-06-08", "0.021")], "2026-06-20");
    expect(manual.map((p) => ({ ...p, automatic: undefined }))).toEqual(automatic.map((p) => ({ ...p, automatic: undefined })));
    expect(manual[1].automatic).toBe(false);
    expect(automatic[1].automatic).toBe(true);
  });

  it("rollover manual pada akhir periode otomatis diterima dan periode di antaranya terbentuk otomatis", () => {
    const view = periods([draw, { type: "ROLLOVER", eventId: "r2", drawdownId: "d1", date: "2026-07-08", benchmarkRate: "0.022" }], "2026-07-20");
    expect(view.map((p) => [p.start, p.automatic, p.benchmarkRate])).toEqual([["2026-05-08", false, "0.02"], ["2026-06-08", true, null], ["2026-07-08", false, "0.022"]]);
  });

  it("rollover manual di tengah periode tetap ditolak dengan pesan aturan", () => {
    expect(() => periods([draw, { type: "ROLLOVER", eventId: "r3", drawdownId: "d1", date: "2026-06-20", benchmarkRate: "0.021" }], "2026-07-20")).toThrow(/Rollover harus mulai pada akhir periode terakhir/);
  });

  it("drawdown yang sudah lunas tidak mendapat periode otomatis", () => {
    const view = replayBank(facility, [draw, repay("2026-06-08")], "2026-12-01");
    expect(view.drawdowns[0].periods).toHaveLength(1);
    expect(view.drawdowns[0].repaidOn).toBe("2026-06-08");
    expect(view.outstanding).toBe("0.0000");
  });

  it("jumlah periode otomatis tidak bergantung pada berapa kali replay dijalankan", () => {
    const first = replayBank(facility, [draw], "2026-09-30");
    expect(replayBank(facility, [draw], "2026-09-30")).toEqual(first);
    expect(replayBank(facility, [draw], "2026-09-30").drawdowns[0].periods).toHaveLength(5);
  });

  it("bunga periode lama yang terhutang bisa dibayar sesudah periode otomatis terbentuk", () => {
    const payment: BankEvent = { type: "INTEREST_PAYMENT", eventId: "i1", drawdownId: "d1", periodStart: "2026-05-08", date: "2026-06-09", amount: "1205555.5556" };
    const view = replayBank(facility, [draw, payment], "2026-06-20");
    expect(view.drawdowns[0].periods[0]).toMatchObject({ owes: false, interestPaidOn: "2026-06-09", status: "PAID" });
    expect(view.interestOwed).toBe("0.0000");
  });

  it("bunga terhutang tidak lengkap bila rate periode otomatis yang terlewat belum ada", () => {
    const view = replayBank(facility, [draw], "2026-08-20");
    expect(view.interestOwedIncomplete).toBe(true);
    expect(view.interestOwed).toBe("1205555.5556");
  });

  it("fasilitas tanpa periode terlewat memberi angka yang sama dengan sebelumnya", () => {
    const view = replayBank(facility, [draw], "2026-05-30");
    expect(view.drawdowns[0].periods).toHaveLength(1);
    expect(view.drawdowns[0].periods[0]).toMatchObject({ status: "ACTIVE", automatic: false, interest: "1205555.5556" });
  });

  it("periode otomatis yang melewati akhir fasilitas tetap terbentuk dengan peringatan", () => {
    const short = { ...facility, end: "2026-06-30" };
    const p = periods([draw], "2026-06-20", short)[1];
    expect(p.automatic).toBe(true);
    expect(p.warnings.join(" ")).toMatch(/melewati akhir fasilitas 2026-06-30/);
  });

  it("jumlah periode otomatis dibatasi supaya tanggal acuan yang keliru tidak membekukan perhitungan", () => {
    expect(() => replayBank(facility, [draw], "2099-01-01")).toThrow(/Terlalu banyak periode otomatis/);
  });
});

describe("AC-2 pelunasan terlambat", () => {
  it("ditolak bila periode otomatis belum punya rate", () => {
    expect(() => replayBank(facility, [draw, repay("2026-06-20")], "2026-06-30")).toThrow(/menunggu rate/);
  });

  it("diterima dengan rate: periode berakhir pada tanggal pelunasan dan bunga dihitung per hari sebenarnya", () => {
    const view = replayBank(facility, [draw, rate("2026-06-08", "0.021"), repay("2026-06-20")], "2026-06-30");
    const last = view.drawdowns[0].periods[1];
    expect(last).toMatchObject({ start: "2026-06-08", end: "2026-06-20", days: 12, interest: "480000.0000", status: "PAID", automatic: true });
    expect(view.drawdowns[0].repaidOn).toBe("2026-06-20");
    expect(view.outstanding).toBe("0.0000");
    expect(last.warnings).toEqual([]);
  });

  it("sesudah dua periode terlewat membentuk periode di antaranya dan memakai rate periode terakhir", () => {
    const view = replayBank(facility, [draw, rate("2026-07-08", "0.022"), repay("2026-07-20")], "2026-07-31");
    expect(view.drawdowns[0].periods.map((p) => [p.start, p.end, p.automatic])).toEqual([
      ["2026-05-08", "2026-06-08", false], ["2026-06-08", "2026-07-08", true], ["2026-07-08", "2026-07-20", true],
    ]);
    expect(view.drawdowns[0].periods[2]).toMatchObject({ interest: "493333.3333", days: 12 });
    expect(view.interestOwedIncomplete).toBe(true);
  });

  it("pelunasan tepat pada hari jatuh tempo tidak membentuk periode otomatis dan seperti sebelumnya", () => {
    const view = replayBank(facility, [draw, repay("2026-06-08")], "2026-06-30");
    expect(view.drawdowns[0].periods).toHaveLength(1);
    expect(view.drawdowns[0].periods[0]).toMatchObject({ status: "PAID", automatic: false, warnings: [] });
  });

  it("pelunasan lebih awal dari jatuh tempo periode normal tetap ditolak dengan pesan aturan", () => {
    expect(() => replayBank(facility, [draw, repay("2026-06-01")], "2026-06-30")).toThrow(/sebelum jatuh tempo periode berjalan \(2026-06-08\)/);
  });

  it("pelunasan di dalam periode hasil rollover manual tetap ditolak", () => {
    const manual: BankEvent = { type: "ROLLOVER", eventId: "r1", drawdownId: "d1", date: "2026-06-08", benchmarkRate: "0.021" };
    expect(() => replayBank(facility, [draw, manual, repay("2026-06-20")], "2026-06-30")).toThrow(/sebelum jatuh tempo periode berjalan \(2026-07-08\)/);
  });

  it("pelunasan sebagian tetap ditolak", () => {
    const partial: BankEvent = { type: "REPAYMENT", eventId: "p1", drawdownId: "d1", date: "2026-06-20", principal: "100000000" };
    expect(() => replayBank(facility, [draw, rate("2026-06-08", "0.021"), partial], "2026-06-30")).toThrow(/pokok penuh/);
  });

  it("setelah dilunasi, transaksi lanjutan pada drawdown itu ditolak", () => {
    const events = [draw, rate("2026-06-08", "0.021"), repay("2026-06-20"), { type: "ROLLOVER", eventId: "r9", drawdownId: "d1", date: "2026-07-08" } as BankEvent];
    expect(() => replayBank(facility, events, "2026-07-30")).toThrow(/sudah lunas/);
  });

  it("pembalikan pelunasan mengembalikan periode otomatis ke panjang penuh", () => {
    const events: BankEvent[] = [draw, rate("2026-06-08", "0.021"), repay("2026-06-20"), { type: "REVERSAL", eventId: "x1", reversesId: "p1" }];
    const view = replayBank(facility, events, "2026-06-30");
    expect(view.drawdowns[0].repaidOn).toBeNull();
    expect(view.drawdowns[0].periods[1]).toMatchObject({ end: "2026-07-08", status: "ACTIVE" });
  });
});

describe("AC-4 bagian lain tidak berubah", () => {
  const setup: FeeSetup = { basis: "UNDRAWN", tiers: { UNDRAWN: [{ minRatio: "0", rate: "0.001" }] }, paymentDays: [] };

  it("jadwal fee tidak bergantung pada periode otomatis", () => {
    const schedule = feeSchedule(facility, setup, [draw], "2026-08-31");
    const from = schedule.find((s) => s.start === "2026-05-08");
    expect(from).toMatchObject({ undrawn: "600000000.0000", end: "2026-05-31" });
    expect(schedule.at(-1)).toMatchObject({ end: "2026-08-31", undrawn: "600000000.0000" });
  });

  it("pemeriksaan amandemen memperhitungkan periode otomatis yang masih terbuka pada tanggal berlaku", () => {
    expect(() => checkAmendment(facility, [draw], { from: "2026-07-01", end: "2026-07-05" })).toThrow(/sebelum akhir periode/);
    expect(() => checkAmendment(facility, [draw], { from: "2026-07-01", end: "2026-07-08" })).not.toThrow();
  });
});

describe("AC-1 dan AC-4 rate dan bunga pada periode otomatis di semua jalur", () => {
  const setup: FeeSetup = { basis: "UNDRAWN", tiers: { UNDRAWN: [{ minRatio: "0", rate: "0.001" }] }, paymentDays: ["05-25"] };
  const payment: BankEvent = { type: "INTEREST_PAYMENT", eventId: "i1", drawdownId: "d1", periodStart: "2026-05-08", date: "2026-06-09", amount: "1205555.5556" };

  it("jadwal fee dan fee accrued tidak error dan sama dengan tanpa rate pada periode otomatis", () => {
    const withRate = [draw, rate("2026-06-08", "0.021")];
    expect(() => feeSchedule(facility, setup, withRate, "2026-08-31")).not.toThrow();
    expect(feeSchedule(facility, setup, withRate, "2026-08-31")).toEqual(feeSchedule(facility, setup, [draw], "2026-08-31"));
    expect(accruedFee(facility, setup, withRate, "2026-08-31")).toEqual(accruedFee(facility, setup, [draw], "2026-08-31"));
    expect(() => feeSchedule(facility, setup, [draw, payment], "2026-08-31")).not.toThrow();
  });

  it("replay pada tanggal sebelum periode otomatis tetap berhasil dan sama dengan tanpa transaksi yang lebih baru", () => {
    expect(replayBank(facility, [draw, rate("2026-06-08", "0.021")], "2026-06-05")).toEqual(replayBank(facility, [draw], "2026-06-05"));
    expect(replayBank(facility, [draw, payment], "2026-06-05")).toEqual(replayBank(facility, [draw], "2026-06-05"));
  });

  it("replay pada tanggal sesudah rate memperlihatkan rate dan periode otomatisnya", () => {
    const view = replayBank(facility, [draw, rate("2026-06-08", "0.021")], "2026-06-10");
    expect(view.drawdowns[0].periods[1]).toMatchObject({ benchmarkRate: "0.021", automatic: true, status: "ACTIVE" });
  });

  it("drawdown lain tidak mendapat periode tambahan dari rate drawdown pertama", () => {
    const second: BankEvent = { type: "DRAWDOWN", id: "d2", eventId: "d2", date: "2026-06-01", amount: "100000000", tenor: "1M", benchmarkRate: "0.02" };
    const view = replayBank(facility, [draw, second, rate("2026-06-08", "0.021")], "2026-06-05");
    expect(view.drawdowns.map((d) => d.periods.length)).toEqual([1, 1]);
  });

  it("pemeriksaan amandemen yang berlaku sebelum rate pada periode otomatis tidak error", () => {
    expect(() => checkAmendment(facility, [draw, rate("2026-06-08", "0.021")], { from: "2026-05-20", end: "2027-01-01" })).not.toThrow();
  });

  it("rate untuk tanggal yang jauh di masa depan tetap ditolak oleh batas periode", () => {
    expect(() => replayBank(facility, [draw, rate("2099-01-01", "0.021")], "2026-06-05")).toThrow(/Terlalu banyak periode otomatis/);
  });

  it("rate untuk tanggal yang bukan awal periode tetap ditolak dengan pesan aturan", () => {
    expect(() => replayBank(facility, [draw, rate("2026-06-09", "0.021")], "2026-06-20")).toThrow(/Tidak ada periode yang mulai 2026-06-09/);
  });
});
