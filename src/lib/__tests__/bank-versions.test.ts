import { describe, expect, it } from "vitest";
import {
  accruedFee, checkAmendment, feeSchedule, replayBank, termsAt, type BankEvent, type BankFacility, type FacilityVersion, type FeeSetup,
} from "@/lib/calc/bank";

const base: BankFacility = {
  plafond: "1000000000", facilityType: "REVOLVING", start: "2026-01-01", end: "2027-12-31", margins: { "1M": "0.015", "3M": "0.02" },
};
const setup: FeeSetup = {
  basis: null,
  tiers: {
    UNDRAWN: [{ minRatio: "0.5", rate: "0.0075" }, { minRatio: "0", rate: "0.005" }],
    UTILIZATION: [{ minRatio: "0.5", rate: "0.0025" }, { minRatio: "0", rate: "0.005" }],
  },
  paymentDays: [],
};
const withVersions = (...versions: FacilityVersion[]): BankFacility => ({ ...base, versions });

const drawn: BankEvent = { type: "DRAWDOWN", id: "d1", eventId: "d1", date: "2026-03-01", amount: "400000000", tenor: "3M", benchmarkRate: "0.04" };
const rolled: BankEvent = { type: "ROLLOVER", eventId: "r1", drawdownId: "d1", date: "2026-06-01", benchmarkRate: "0.042" };
const events = [drawn, rolled];
const periodsOf = (facility: BankFacility, list = events) => replayBank(facility, list, "2026-07-01").drawdowns[0].periods;

describe("AC-1 syarat yang berlaku pada tiap tanggal", () => {
  it("tanpa versi hasilnya sama dengan sebelumnya, juga dengan daftar versi kosong", () => {
    const plain = replayBank(base, events, "2026-07-01");
    expect(replayBank(withVersions(), events, "2026-07-01")).toEqual(plain);
    expect(feeSchedule(withVersions(), setup, events, "2026-06-30")).toEqual(feeSchedule(base, setup, events, "2026-06-30"));
    expect(accruedFee(withVersions(), setup, events, "2026-06-30")).toEqual(accruedFee(base, setup, events, "2026-06-30"));
  });

  it("margin baru berlaku untuk periode yang mulai sesudah tanggal berlaku, periode lama tidak berubah", () => {
    const [first, second] = periodsOf(withVersions({ from: "2026-05-01", margins: { "3M": "0.03" } }));
    expect(first).toMatchObject({ start: "2026-03-01", effectiveRate: "0.06000000", interest: "6133333.3333" });
    expect(second).toMatchObject({ start: "2026-06-01", effectiveRate: "0.07200000", interest: "7360000.0000" });
  });

  it("periode yang mulai tepat pada tanggal berlaku memakai margin baru", () => {
    const [, second] = periodsOf(withVersions({ from: "2026-06-01", margins: { "3M": "0.03" } }));
    expect(second.effectiveRate).toBe("0.07200000");
  });

  it("margin tenor lain tetap dari versi sebelumnya", () => {
    expect(termsAt(withVersions({ from: "2026-05-01", margins: { "3M": "0.03" } }), "2026-06-01").margins).toEqual({ "1M": "0.015", "3M": "0.03" });
  });

  it("drawdown sebelum tanggal berlaku diperiksa dengan plafon lama", () => {
    const f = withVersions({ from: "2026-04-01", plafond: "1200000000" });
    const big: BankEvent = { type: "DRAWDOWN", id: "d2", eventId: "d2", date: "2026-03-10", amount: "700000000", tenor: "1M", benchmarkRate: "0.04" };
    expect(() => replayBank(f, [drawn, big], "2026-04-15")).toThrow(/melebihi undrawn 600000000/);
  });

  it("drawdown pada atau sesudah tanggal berlaku memakai plafon baru", () => {
    const f = withVersions({ from: "2026-04-01", plafond: "1200000000" });
    const big: BankEvent = { type: "DRAWDOWN", id: "d2", eventId: "d2", date: "2026-04-01", amount: "700000000", tenor: "1M", benchmarkRate: "0.04" };
    expect(replayBank(f, [drawn, big], "2026-04-15").undrawn).toBe("100000000.0000");
  });

  it("undrawn pada tanggal tertentu memakai plafon yang berlaku saat itu", () => {
    const f = withVersions({ from: "2026-04-01", plafond: "1200000000" });
    expect(replayBank(f, [drawn], "2026-03-15").undrawn).toBe("600000000.0000");
    expect(replayBank(f, [drawn], "2026-04-15").undrawn).toBe("800000000.0000");
  });

  it("tanggal akhir baru memperbolehkan drawdown sesudah tanggal akhir lama, hanya bila sudah berlaku", () => {
    const late: BankEvent = { type: "DRAWDOWN", id: "d3", eventId: "d3", date: "2028-01-10", amount: "1000", tenor: "1M", benchmarkRate: "0.04" };
    expect(() => replayBank(base, [late], "2028-01-10")).toThrow(/di luar periode fasilitas/);
    expect(replayBank(withVersions({ from: "2027-06-01", end: "2028-06-30" }), [late], "2028-01-10").outstanding).toBe("1000.0000");
    expect(() => replayBank(withVersions({ from: "2028-02-01", end: "2028-06-30" }), [late], "2028-01-10")).toThrow(/sesudah akhir fasilitas yang berlaku/);
  });

  it("segmen fee dipecah pada tanggal berlaku dan memakai plafon serta ambang tarif yang berlaku", () => {
    const f = withVersions({ from: "2026-04-01", plafond: "500000000" });
    const segments = feeSchedule(f, setup, [drawn], "2026-04-30");
    const before = segments.find((s) => s.end === "2026-04-01")!;
    const after = segments.find((s) => s.start === "2026-04-01")!;
    expect(before).toMatchObject({ undrawn: "600000000.0000", byUndrawn: { rate: "0.0075" } });
    expect(after).toMatchObject({ undrawn: "100000000.0000", byUndrawn: { rate: "0.005" } });
  });

  it("versi diterapkan menurut tanggal berlaku walau daftarnya tidak berurutan", () => {
    const a: FacilityVersion = { from: "2026-02-01", margins: { "3M": "0.025" } };
    const b: FacilityVersion = { from: "2026-05-01", margins: { "3M": "0.03" } };
    expect(termsAt(withVersions(b, a), "2026-03-01").margins["3M"]).toBe("0.025");
    expect(termsAt(withVersions(b, a), "2026-06-01").margins["3M"]).toBe("0.03");
  });

  it("dua versi pada tanggal berlaku yang sama ditolak", () => {
    const f = withVersions({ from: "2026-05-01", margins: { "3M": "0.03" } }, { from: "2026-05-01", plafond: "900000000" });
    expect(() => replayBank(f, events, "2026-07-01")).toThrow(/berlaku pada tanggal yang sama/);
  });

  it("versi tanpa perubahan atau dengan nilai tidak sah ditolak", () => {
    expect(() => replayBank(withVersions({ from: "2026-05-01" }), events, "2026-07-01")).toThrow(/tidak mengubah apa pun/);
    expect(() => replayBank(withVersions({ from: "2026-05-01", margins: { "3M": "0" } }), events, "2026-07-01")).toThrow(/margin/i);
    expect(() => replayBank(withVersions({ from: "2026-05-01", plafond: "0" }), events, "2026-07-01")).toThrow(/plafon/i);
    expect(() => replayBank(withVersions({ from: "2026-05-01", end: "2025-12-31" }), events, "2026-07-01")).toThrow(/tanggal akhir/i);
    expect(() => replayBank(withVersions({ from: "2025-12-31", plafond: "1" }), events, "2026-07-01")).toThrow(/sebelum fasilitas mulai/);
    expect(() => replayBank(withVersions({ from: "2026-07-01", end: "2026-06-15" }), events, "2026-07-01")).toThrow(/sebelum tanggal berlaku/);
  });

  it("plafon baru di bawah outstanding pada tanggal berlaku ditolak", () => {
    expect(() => replayBank(withVersions({ from: "2026-04-01", plafond: "300000000" }), events, "2026-07-01")).toThrow(/di bawah outstanding/);
    expect(replayBank(withVersions({ from: "2026-04-01", plafond: "400000000" }), events, "2026-07-01").undrawn).toBe("0.0000");
  });
});

describe("AC-3 pemeriksaan amandemen terhadap transaksi yang ada", () => {
  it("amandemen yang sah lolos", () => {
    expect(() => checkAmendment(base, events, { from: "2026-07-01", margins: { "3M": "0.03" } })).not.toThrow();
  });

  it("tanggal akhir sebelum akhir periode drawdown yang masih terbuka ditolak", () => {
    expect(() => checkAmendment(base, events, { from: "2026-07-01", end: "2026-08-01" })).toThrow(/sebelum akhir periode/);
    expect(() => checkAmendment(base, events, { from: "2026-07-01", end: "2026-09-01" })).not.toThrow();
  });

  it("drawdown yang sudah lunas tidak menahan tanggal akhir yang lebih awal", () => {
    const repaid: BankEvent = { type: "REPAYMENT", eventId: "p1", drawdownId: "d1", date: "2026-09-01", principal: "400000000" };
    expect(() => checkAmendment(base, [...events, repaid], { from: "2026-09-01", end: "2026-09-01" })).not.toThrow();
  });

  it("tanggal akhir baru sebelum tanggal berlaku ditolak walau tidak ada drawdown, dan sama dengan tanggal berlaku diterima", () => {
    expect(() => checkAmendment(base, [], { from: "2026-07-01", end: "2026-06-15" })).toThrow(/sebelum tanggal berlaku/);
    expect(() => checkAmendment(base, [], { from: "2026-07-01", end: "2026-07-01" })).not.toThrow();
  });

  it("perpanjangan yang berlaku sesudah fasilitas berakhir ditolak supaya tidak ada jeda yang ditagih fee", () => {
    const short = { ...base, end: "2026-06-30" };
    expect(() => checkAmendment(short, [], { from: "2026-09-01", end: "2027-12-31" })).toThrow(/sesudah akhir fasilitas yang berlaku \(2026-06-30\)/);
    expect(() => checkAmendment(short, [], { from: "2026-06-30", end: "2027-12-31" })).not.toThrow();
    expect(() => checkAmendment(short, [], { from: "2026-09-01", margins: { "3M": "0.03" } })).toThrow(/sesudah akhir fasilitas yang berlaku/);
  });

  it("memakai tanggal akhir dari amandemen sebelumnya untuk amandemen berikutnya", () => {
    const extended = { ...base, end: "2026-06-30", versions: [{ from: "2026-06-01", end: "2027-06-30" }] };
    expect(() => checkAmendment(extended, [], { from: "2026-09-01", margins: { "3M": "0.03" } })).not.toThrow();
    expect(() => checkAmendment(extended, [], { from: "2027-07-01", margins: { "3M": "0.03" } })).toThrow(/sesudah akhir fasilitas yang berlaku \(2027-06-30\)/);
  });

  it("tanggal akhir yang sama atau lebih awal dari mulai fasilitas ditolak", () => {
    expect(() => checkAmendment(base, [], { from: "2026-02-01", end: "2026-01-01" })).toThrow(/tanggal akhir/i);
  });

  it("plafon di bawah outstanding ditolak dengan pesan aturan", () => {
    expect(() => checkAmendment(base, events, { from: "2026-07-01", plafond: "300000000" })).toThrow(/di bawah outstanding/);
  });
});
