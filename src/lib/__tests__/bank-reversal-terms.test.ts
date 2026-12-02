import { describe, expect, it } from "vitest";
import { accruedFee, feeSchedule, replayBank, type BankEvent, type BankFacility, type FeeSetup } from "@/lib/calc/bank";

const facility: BankFacility = {
  plafond: "1000000000", facilityType: "REVOLVING", start: "2026-01-01", end: "2028-12-31", margins: { "1M": "0.015" },
};
const setup: FeeSetup = { basis: "UNDRAWN", tiers: { UNDRAWN: [{ minRatio: "0", rate: "0.001" }] }, paymentDays: ["05-25"] };

const drawA: BankEvent = { type: "DRAWDOWN", eventId: "a", id: "A", date: "2026-05-08", amount: "400000000", tenor: "1M", benchmarkRate: "0.02" };
const repayA: BankEvent = { type: "REPAYMENT", eventId: "ra", drawdownId: "A", date: "2026-06-08", principal: "400000000" };
const drawB: BankEvent = { type: "DRAWDOWN", eventId: "b", id: "B", date: "2026-06-09", amount: "800000000", tenor: "1M", benchmarkRate: "0.02" };
const rollA: BankEvent = { type: "ROLLOVER", eventId: "o", drawdownId: "A", date: "2026-06-08", benchmarkRate: "0.021" };
const payA: BankEvent = {
  type: "INTEREST_PAYMENT", eventId: "i", drawdownId: "A", periodStart: "2026-05-08", date: "2026-06-10", amount: "1205555.5556",
};

const reverse = (...ids: string[]): BankEvent[] => ids.map((id) => ({ type: "REVERSAL", eventId: `x-${id}`, reversesId: id }));

const histories: [string, BankEvent[], string[]][] = [
  ["pelunasan dibalik lebih dulu", [drawA, repayA, { ...drawB, amount: "400000000" } as BankEvent], ["ra", "b", "a"]],
  ["pelunasan dibalik sesudah drawdown baru", [drawA, repayA, drawB], ["b", "ra", "a"]],
  ["rollover dengan pembayaran bunga", [drawA, rollA, payA], ["i", "o", "a"]],
  ["dua drawdown lalu keduanya dibalik", [drawA, { ...drawB, date: "2026-05-09", amount: "500000000" } as BankEvent], ["a", "b"]],
];

const changes: [string, Partial<BankFacility>][] = [
  ["plafon menjadi 500 juta", { plafond: "500000000" }],
  ["plafon menjadi 1", { plafond: "1" }],
  ["periode fasilitas digeser", { start: "2027-01-01", end: "2027-12-31" }],
  ["margin tenor diganti", { margins: { "6M": "0.03" } }],
  ["menjadi term loan dengan plafon 500 juta", { facilityType: "TERM_LOAN", plafond: "500000000" }],
];

describe("AC-3 riwayat yang seluruhnya dibalik tidak pernah menggagalkan hitungan", () => {
  describe.each(histories)("%s", (_name, events, order) => {
    const cancelled = [...events, ...reverse(...order)];

    it("sah pada ketentuan awal", () => {
      expect(replayBank(facility, cancelled, "2026-12-31").drawdowns).toEqual([]);
    });

    it.each(changes)("tetap bisa dihitung setelah %s", (_label, change) => {
      const changed = { ...facility, ...change };
      expect(replayBank(changed, cancelled, "2027-12-31")).toEqual(replayBank(changed, [], "2027-12-31"));
      expect(feeSchedule(changed, setup, cancelled, "2027-06-30")).toEqual(feeSchedule(changed, setup, [], "2027-06-30"));
      expect(accruedFee(changed, setup, cancelled, "2027-06-30")).toEqual(accruedFee(changed, setup, [], "2027-06-30"));
    });
  });
});

describe("AC-4 hasil akhir yang tidak sah tetap ditolak", () => {
  it("menyebut pembalik yang pertama merusak riwayat", () => {
    expect(() => replayBank(facility, [drawA, repayA, drawB, ...reverse("ra")], "2026-12-31")).toThrow(/bergantung.*undrawn/i);
  });

  it("transaksi yang dicatat sesudah pembalik tidak menyelamatkan pembalik yang salah", () => {
    const events = [drawA, repayA, drawB, ...reverse("ra"), { ...rollA, eventId: "late" } as BankEvent];
    expect(() => replayBank(facility, events, "2026-12-31")).toThrow(/bergantung|undrawn/i);
  });

  it("menolak bila sisa transaksi melanggar ketentuan sekarang", () => {
    expect(() => replayBank({ ...facility, plafond: "300000000" }, [drawA], "2026-12-31")).toThrow(/undrawn/i);
  });
});
