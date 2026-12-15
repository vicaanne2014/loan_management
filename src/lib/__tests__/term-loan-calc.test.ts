import Decimal from "decimal.js";
import { describe, expect, it } from "vitest";
import { periodStarts, termSchedule, type TermInput } from "@/lib/calc/term-loan";

const flat = (base = "0.0369"): TermInput["rateFor"] => (start) => ({ base, rateDate: start, projected: start > "2026-12-08" });
const input = (over: Partial<TermInput> = {}): TermInput => ({
  drawdowns: [{ id: "a", date: "2026-07-16", amount: "8000000", margin: "0.015" }],
  repayments: [], pouringDate: "2028-01-01", firstDue: "2028-01-01", installments: 5, facilityMargin: "0.015",
  rateFor: flat(), paid: new Set<string>(), ...over,
});
const add = (values: string[]) => values.reduce((a, v) => a.plus(v), new Decimal(0)).toFixed(4);

describe("AC-1 sebelum pouring date", () => {
  it("periode tahunan; bunga tak dibayar menambah pokok; periode terakhir berhenti di pouring date", () => {
    const [d] = termSchedule(input()).drawdowns;
    expect(d.periods.map((p) => [p.start, p.end, p.days])).toEqual([["2026-07-16", "2027-07-16", 365], ["2027-07-16", "2028-01-01", 169]]);
    expect(d.periods[0]).toMatchObject({ opening: "8000000.0000", interest: "420966.6667", capitalized: "357821.6667", closing: "8357821.6667", paid: false });
    expect(d.periods[1]).toMatchObject({ opening: "8357821.6667", interest: "203631.3601", closing: "8530908.3228" });
    expect(d.atPouring).toBe("8530908.3228");
  });

  it("bunga yang ditandai dibayar tidak menambah pokok", () => {
    const [d] = termSchedule(input({ paid: new Set(["a:2027-07-16"]) })).drawdowns;
    expect(d.periods[0]).toMatchObject({ paid: true, closing: "8000000.0000" });
    expect(d.periods[1]).toMatchObject({ opening: "8000000.0000", interest: "194913.3333" });
  });

  it("pelunasan di tengah periode memecah hari", () => {
    const [d] = termSchedule(input({ repayments: [{ drawdownId: "a", date: "2027-01-01", amount: "3000000" }] })).drawdowns;
    expect(d.periods[0]).toMatchObject({ repaid: "3000000.0000", interest: "336196.6667", closing: "5285767.1667" });
    expect(d.periods[0].segments).toEqual([{ principal: "8000000.0000", days: 169 }, { principal: "5000000.0000", days: 196 }]);
  });

  it("tiap penarikan punya tanggal suku bunga sendiri", () => {
    const draws = [{ id: "a", date: "2026-07-16", amount: "8000000", margin: "0.015" }, { id: "b", date: "2026-09-07", amount: "4000000", margin: "0.015" }];
    const s = termSchedule(input({ drawdowns: draws, rateFor: (start) => ({ base: start === "2026-09-07" ? "0.05" : "0.0369", rateDate: start, projected: false }) }));
    expect(s.drawdowns.map((d) => d.periods[0].rateDate)).toEqual(["2026-07-16", "2026-09-07"]);
    expect(s.drawdowns[1].periods[0].interest).toBe("263611.1111");
  });

  it("penarikan pada atau setelah pouring date disebut, bukan dibuang diam-diam", () => {
    const s = termSchedule(input({ drawdowns: [...input().drawdowns, { id: "late", date: "2028-03-01", amount: "1", margin: "0.015" }] }));
    expect(s.excluded).toEqual(["late"]);
    expect(s.drawdowns.map((d) => d.id)).toEqual(["a"]);
  });
});

describe("AC-2 angsuran", () => {
  it("angsuran pertama di pouring date tanpa bunga; pokok pas jumlahnya dan habis", () => {
    const s = termSchedule(input());
    expect(s.totalAtPouring).toBe("8530908.3228");
    expect(s.installments.map((i) => i.due)).toEqual(["2028-01-01", "2029-01-01", "2030-01-01", "2031-01-01", "2032-01-01"]);
    expect(s.installments[0]).toMatchObject({ days: 0, interest: "0.0000", principal: "1706181.6646", closing: "6824726.6582" });
    expect(s.installments[1]).toMatchObject({ days: 366, opening: "6824726.6582" });
    expect(s.installments[1].interest).toBe("360106.7021");
    expect(add(s.installments.map((i) => i.principal))).toBe(s.totalAtPouring);
    expect(s.installments.at(-1)!.closing).toBe("0.0000");
    for (const i of s.installments) expect(i.total).toBe(add([i.principal, i.interest]));
  });

  it("angsuran pertama setahun kemudian menanggung bunga sejak pouring date, sekali saja", () => {
    const s = termSchedule(input({ firstDue: "2029-01-01" }));
    expect(s.installments.map((i) => i.days)).toEqual([366, 365, 365, 365, 366]);
    expect(s.installments[0].start).toBe("2028-01-01");
    for (let i = 1; i < s.installments.length; i++) expect(s.installments[i].start).toBe(s.installments[i - 1].due);
  });

  it("pembulatan tidak menyisakan sisa", () => {
    const s = termSchedule(input({ drawdowns: [{ id: "a", date: "2027-12-31", amount: "100", margin: "0" }], rateFor: flat("0"), facilityMargin: "0", installments: 3 }));
    expect(s.installments.map((i) => i.principal)).toEqual(["33.3333", "33.3334", "33.3333"]);
    expect(s.installments.at(-1)!.closing).toBe("0.0000");
  });

  it("pelunasan setelah pouring date menurunkan angsuran berikutnya; kelebihan diberi catatan, tidak pernah negatif", () => {
    const s = termSchedule(input({ repayments: [{ drawdownId: "a", date: "2028-06-01", amount: "2000000" }] }));
    expect(add(s.installments.map((i) => i.principal))).toBe(new Decimal(s.totalAtPouring).minus("2000000").toFixed(4));
    expect(s.installments.at(-1)!.closing).toBe("0.0000");
    const over = termSchedule(input({ repayments: [{ drawdownId: "a", date: "2027-01-01", amount: "99000000" }] }));
    expect(over.problems.join(" ")).toContain("melebihi");
    expect(over.drawdowns[0].periods[0]).toMatchObject({ repaid: "8000000.0000", interest: "194913.3333", closing: "165676.3333" });
    expect(over.totalAtPouring).toBe("169107.4142");
    for (const i of over.installments) expect(new Decimal(i.closing).isNegative()).toBe(false);
    const none = termSchedule(input({ paid: new Set(["a:2027-07-16", "a:2028-01-01"]), repayments: [{ drawdownId: "a", date: "2027-01-01", amount: "8000000" }] }));
    expect(none.totalAtPouring).toBe("0.0000");
    expect(none.installments).toEqual([]);
  });
});

describe("AC-4 suku bunga hilang", () => {
  it("tidak dianggap nol: jadwal ditolak dengan tanggalnya", () => {
    const s = termSchedule(input({ rateFor: () => null }));
    expect(s.problems.join(" ")).toContain("2026-07-16");
    expect(s.complete).toBe(false);
    expect(s.installments).toEqual([]);
  });

  it("periodStarts menyebut semua tanggal yang butuh suku bunga", () => {
    expect(periodStarts(input())).toEqual(["2026-07-16", "2027-07-16", "2028-01-01", "2029-01-01", "2030-01-01", "2031-01-01"]);
  });
});

describe("contoh ASA: bunga digulung setelah PPh", () => {
  it("dua penarikan, tidak pernah dibayar, lima angsuran mulai 1 Jan 2029", () => {
    const s = termSchedule(input({ firstDue: "2029-01-01", drawdowns: [...input().drawdowns, { id: "b", date: "2026-09-07", amount: "4000000", margin: "0.015" }] }));
    expect(s.totalAtPouring).toBe("12769221.6771");
    expect(s.installments.map((i) => [i.principal, i.interest])).toEqual([
      ["2553844.3354", "673767.9818"], ["2553844.3354", "537541.6685"], ["2553844.3354", "403156.2514"],
      ["2553844.3355", "268770.8343"], ["2553844.3354", "134753.5964"],
    ]);
  });
});
