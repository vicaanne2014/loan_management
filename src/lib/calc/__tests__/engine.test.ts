import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import Decimal from "decimal.js";
import {
  addMonths, calculate, rateBasedDate, resolveInterestBase, suggestDays, tenorForDays,
} from "../engine";

/**
 * GOLDEN DATASET (AM-10/AM-11): 31 baris kertas kerja fasilitas 234004
 * (perhitungan_loan.xlsx). Angka ekspektasi TIDAK BOLEH diubah.
 */
const rows = readFileSync("scripts/golden-kpp-234004.tsv", "utf8")
  .trim()
  .split(/\r?\n/)
  .slice(1)
  .map((l) => {
    const [excel_row, tranche, type, base, bench, margin, days, excel_interest, , flag] = l.split("\t");
    return { excel_row, tranche, type, base, bench, margin, days: Number(days), excel_interest, flag };
  });

describe("golden dataset — fasilitas 234004 (31 baris)", () => {
  it("memuat 31 baris", () => expect(rows).toHaveLength(31));

  it.each(rows)("baris Excel $excel_row ($type, tranche #$tranche)", (r) => {
    const res = calculate({
      txnType: r.type as "DRAWDOWN",
      disbursementDate: "2024-01-01",
      days: r.days,
      drawdownAmount: "0",
      settlementPrincipal: "0",
      interestBase: r.base,
      baseMode: "TRANCHE_REMAINING",
      baseFormula: "golden",
      benchmarkRate: r.bench,
      marginRate: r.margin,
      whtRate: "0.15",
    });
    const diff = new Decimal(res.interest).minus(r.excel_interest).abs();
    expect(diff.lessThan("0.0001")).toBe(true);
    // WHT selalu negatif dan = −15% bunga (AM-3)
    expect(new Decimal(res.wht).isNegative() || new Decimal(res.interest).isZero()).toBe(true);
    expect(new Decimal(res.wht).plus(new Decimal(res.interest).times("0.15")).abs().lessThanOrEqualTo("0.0001")).toBe(true);
  });
});

describe("aturan kalkulasi", () => {
  it("Due Date diturunkan dari Days (Days adalah input)", () => {
    const r = calculate({
      txnType: "SETTLEMENT", disbursementDate: "2024-03-04", days: 72, drawdownAmount: "0",
      settlementPrincipal: "2000000", interestBase: "2000000", baseMode: "SETTLEMENT_AMOUNT", baseFormula: "",
      benchmarkRate: "0.0533352", marginRate: "0.015", whtRate: "0.15",
    });
    expect(r.dueDate).toBe("2024-05-15");
    expect(r.interest).toBe("27334.0800");
    expect(r.wht).toBe("-4100.1120");
    expect(r.total).toBe("2023233.9680"); // Total = pokok + bunga + WHT (penjumlahan)
    expect(r.trace).toHaveLength(9);
  });

  it("tenor dari jumlah hari", () => {
    expect(tenorForDays(14)).toBe("1M");
    expect(tenorForDays(31)).toBe("1M");
    expect(tenorForDays(32)).toBe("3M");
    expect(tenorForDays(92)).toBe("3M");
    expect(tenorForDays(120)).toBe("6M");
    expect(tenorForDays(365)).toBe("1Y");
  });

  it("rate based date = 2 hari kerja sebelum pencairan (sesuai kertas kerja)", () => {
    expect(rateBasedDate("2024-03-04")).toBe("2024-02-29"); // Senin → Kamis
    expect(rateBasedDate("2020-06-08")).toBe("2020-06-04");
    expect(rateBasedDate("2023-12-05")).toBe("2023-12-01");
  });

  it("saran Days = 3 bulan kalender; Days tetap INPUT user", () => {
    expect(suggestDays("2020-06-08", 3)).toBe(92);
    // Excel baris 23 memakai 91 (7 Mar 2021 hari Minggu → 8 Mar), tetapi baris 40/41
    // tidak digeser meski jatuh di akhir pekan. Tidak ada aturan konsisten → Days input.
    expect(suggestDays("2020-12-07", 3)).toBe(90);
    expect(suggestDays("2023-12-05", 3)).toBe(91); // Excel baris 28 memakai 90
    expect(addMonths("2024-11-30", 3)).toBe("2025-02-28");
  });

  it("basis baris periode = outstanding awal periode − pelunasan tengah periode (baris Excel 11)", () => {
    const b = resolveInterestBase({
      txnType: "DRAWDOWN", isPeriodRow: true, closesTranche: false, drawdownAmount: "16000000",
      settlementPrincipal: "0", outstandingAtStart: "16000000",
      midPeriodSettlements: [
        { label: "baris 12", amount: "1000000" }, { label: "baris 13", amount: "1000000" },
        { label: "baris 14", amount: "1500000" },
      ],
    });
    expect(b.amount).toBe("12500000.0000");
    expect(b.mode).toBe("DRAWDOWN_NET");
  });

  it("pelunasan penutup memakai sisa tranche (baris Excel 35)", () => {
    const b = resolveInterestBase({
      txnType: "SETTLEMENT", isPeriodRow: false, closesTranche: true, drawdownAmount: "0",
      settlementPrincipal: "2000000", outstandingAtStart: "1000000", midPeriodSettlements: [],
    });
    expect(b.amount).toBe("1000000.0000");
    expect(b.mode).toBe("TRANCHE_REMAINING");
  });

  it("basis negatif ditolak", () => {
    expect(() =>
      resolveInterestBase({
        txnType: "INTEREST", isPeriodRow: true, closesTranche: false, drawdownAmount: "0",
        settlementPrincipal: "0", outstandingAtStart: "1000000",
        midPeriodSettlements: [{ label: "x", amount: "2000000" }],
      }),
    ).toThrow(/negatif/);
  });

  it("presisi tidak hilang pada nilai besar (IDR)", () => {
    const r = calculate({
      txnType: "DRAWDOWN", disbursementDate: "2026-06-01", days: 92, drawdownAmount: "150000000000",
      settlementPrincipal: "0", interestBase: "150000000000", baseMode: "FULL_DRAWDOWN", baseFormula: "",
      benchmarkRate: "0.0549", marginRate: "0.02", whtRate: "0.15",
    });
    expect(r.interest).toBe("2871166666.6667"); // 150 M × 7,49% × 92 ÷ 360
  });
});
