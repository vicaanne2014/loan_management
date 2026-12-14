import { describe, expect, it } from "vitest";
import { journalOf, prorate } from "@/lib/calc/accrual";
import { bankTermSchedule } from "@/lib/calc/bank-term";
import { quarterlySchedule } from "@/lib/calc/leasing";

describe("akrual", () => {
  it("porsi bunga sampai akhir bulan sesuai contoh leasing", () => {
    expect(prorate("856878000", "2026-10-05", "2027-01-05", "2026-11-30")).toEqual({ days: 56, amount: "521577913.04" });
  });
  it("periode yang belum mulai atau sudah selesai tidak diakru", () => {
    expect(prorate("100", "2026-12-01", "2027-03-01", "2026-11-30")).toBeNull();
    expect(prorate("100", "2026-08-01", "2026-11-01", "2026-11-30")).toBeNull();
  });
  it("jurnal dijumlahkan per jenis dan trading partner, debit sama dengan kredit", () => {
    const line = { type: "INTERCOMPANY" as const, partner: "A0515", partnerName: "KPP", agreement: "x", currency: "USD", from: "", to: "", days: 1 };
    const [journal] = journalOf([{ ...line, amount: "50290.36" }, { ...line, amount: "14938.80" }]);
    expect(journal.entries.map((e) => [e.account, e.debit, e.credit])).toEqual([["1111101000", "65229.16", "0.00"], ["7100101000", "0.00", "65229.16"]]);
  });
});

describe("term loan bank", () => {
  it("8 miliar 4 tahun dibagi rata 2 miliar", () => {
    const rows = bankTermSchedule({ start: "2026-01-01", end: "2030-01-01", amount: "8000000000", rate: "0.0375" });
    expect(rows.map((r) => r.principal)).toEqual(Array(4).fill("2000000000.0000"));
    expect(rows.at(-1)!.closing).toBe("0.0000");
    expect(rows[0].interest).toBe("304166666.6700");
  });
  it("tanpa rate, bunga kosong tetapi pokok tetap terjadwal", () => {
    expect(bankTermSchedule({ start: "2026-01-01", end: "2027-01-01", amount: "100", rate: null })[0]).toMatchObject({ principal: "100.0000", interest: null });
  });
});

describe("leasing per 3 bulan", () => {
  it("kontrak KAF contoh: 20 angsuran, pokok 3.371.540.000, bunga pertama 90 hari", () => {
    const rows = quarterlySchedule("2025-01-05", "67430748753", 60, "0.0765");
    expect(rows).toHaveLength(20);
    expect(rows[0].principal).toBe("3371540000.0000");
    expect(rows.at(-1)!.principal).toBe("3371488753.0000");
    expect(Number(rows[1].interest)).toBeGreaterThan(1_200_000_000);
  });
  it("20 baris bunga KAF: selisih pembulatan per unit paling besar Rp 5.000", () => {
    const expected = [1017363000, 1238747000, 1186446000, 1120532000, 1031693000, 977959000, 922792000, 856878000, 773770000, 717169000,
      659137000, 593224000, 521578000, 456382000, 395482000, 329569000, 257924000, 195593000, 131828000, 65914000];
    const rows = quarterlySchedule("2025-01-24", "67430748753", 60, "0.0765", "2025-04-05");
    expect(rows.map((r) => r.due_date).slice(0, 2)).toEqual(["2025-04-05", "2025-07-05"]);
    expect(rows.at(-1)!.due_date).toBe("2030-01-05");
    rows.forEach((r, i) => expect(Math.abs(Number(r.interest) - expected[i])).toBeLessThanOrEqual(5000));
  });
});
