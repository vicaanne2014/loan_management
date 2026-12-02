import { describe, expect, it } from "vitest";
import { parseEventInput, parseFacilityInput } from "@/lib/bank-cash-input";

const facilityForm = {
  bank_id: "b1", agreement_number: "BNK-2026-01", currency_code: "IDR", facility_type: "REVOLVING", plafond_amount: "1000000000",
  start_date: "2026-01-01", end_date: "2028-12-31", margin_1m_pct: "1.5", margin_3m_pct: "", margin_6m_pct: "",
  arrangement_fee: "0", fee_basis: "UNDRAWN", tiers_undrawn: "0 ; 0.10", tiers_utilization: "", fee_payment_days: "05-25, 11-25",
  borrowing_ok: "on", boc_ok: "on",
};

describe("AC-2 form fasilitas bank", () => {
  it("mengubah persen menjadi desimal tanpa galat pembulatan", () => {
    const f = parseFacilityInput(facilityForm);
    expect(f.margins).toEqual({ "1M": "0.015" });
    expect(f.feeTiers).toEqual({ UNDRAWN: [{ minRatio: "0", rate: "0.001" }] });
    expect(f.feePaymentDays).toEqual(["05-25", "11-25"]);
    expect(f.plafond).toBe("1000000000");
    expect(f.feeBasis).toBe("UNDRAWN");
    expect(f.approved).toBe(true);
  });

  it("menandai fasilitas belum disetujui bila salah satu centang kosong", () => {
    expect(parseFacilityInput({ ...facilityForm, boc_ok: "" }).approved).toBe(false);
    expect(parseFacilityInput({ ...facilityForm, borrowing_ok: undefined }).approved).toBe(false);
  });

  it.each([
    ["tanggal akhir sama dengan awal", { end_date: "2026-01-01" }, /akhir/i],
    ["tanggal akhir sebelum awal", { end_date: "2025-12-31" }, /akhir/i],
    ["tanggal tidak ada di kalender", { start_date: "2026-02-30" }, /tanggal/i],
    ["plafon nol", { plafond_amount: "0" }, /plafon/i],
    ["plafon negatif", { plafond_amount: "-5" }, /plafon/i],
    ["plafon memakai koma", { plafond_amount: "1,000" }, /plafon/i],
    ["plafon berhuruf", { plafond_amount: "1e9" }, /plafon/i],
    ["plafon tanpa angka", { plafond_amount: "." }, /plafon/i],
    ["tanpa margin sama sekali", { margin_1m_pct: "" }, /margin/i],
    ["margin memakai koma desimal", { margin_1m_pct: "1,5" }, /margin/i],
    ["margin di atas 50 persen", { margin_1m_pct: "60" }, /margin/i],
    ["margin negatif", { margin_1m_pct: "-1" }, /margin/i],
    ["mata uang tidak dikenal", { currency_code: "EUR" }, /mata uang/i],
    ["jenis fasilitas tidak dikenal", { facility_type: "OVERDRAFT" }, /jenis/i],
    ["tanpa bank", { bank_id: "" }, /bank/i],
    ["tanpa nomor perjanjian", { agreement_number: "  " }, /nomor/i],
    ["tanggal bayar fee salah", { fee_payment_days: "13-40" }, /tanggal bayar/i],
    ["tingkat tarif tidak berformat", { tiers_undrawn: "abc" }, /tarif/i],
    ["dasar fee tanpa tabel tarifnya", { fee_basis: "UTILIZATION" }, /tarif/i],
    ["dasar fee tidak dikenal", { fee_basis: "OTHER" }, /dasar/i],
    ["tanpa dasar fee dan hanya satu tabel tarif", { fee_basis: "" }, /dasar.*tarif|tarif.*dasar/i],
    ["biaya arrangement negatif", { arrangement_fee: "-1" }, /arrangement/i],
    ["margin nol", { margin_1m_pct: "0" }, /margin.*lebih dari nol/i],
    ["margin yang dibulatkan menjadi nol", { margin_1m_pct: "0.0000001" }, /margin/i],
    ["margin dengan terlalu banyak desimal", { margin_1m_pct: "1.1234567" }, /margin.*desimal|di belakang titik/i],
    ["plafon dengan lebih dari empat desimal", { plafond_amount: "100.00001" }, /plafon/i],
    ["plafon dengan lebih dari 19 angka", { plafond_amount: "12345678901234567890" }, /plafon/i],
    ["tarif satu baris yang batasnya bukan nol", { tiers_undrawn: "50 ; 0.1" }, /terakhir.*0/i],
    ["tarif yang batasnya naik", { tiers_undrawn: ["0 ; 0.1", "50 ; 0.2"].join(String.fromCharCode(10)) }, /urutkan/i],
    ["tarif dengan batas yang sama", { tiers_undrawn: ["50 ; 0.2", "50 ; 0.1", "0 ; 0.05"].join(String.fromCharCode(10)) }, /urutkan/i],
  ])("menolak: %s", (_name, change, message) => {
    expect(() => parseFacilityInput({ ...facilityForm, ...change })).toThrow(message);
  });
});

describe("AC-4 dan AC-7 form transaksi", () => {
  it("mengubah rate persen menjadi desimal", () => {
    expect(parseEventInput("DRAWDOWN", { date: "2026-05-08", amount: "400000000", tenor: "1M", benchmark_pct: "2" })).toEqual({
      type: "DRAWDOWN", date: "2026-05-08", amount: "400000000", tenor: "1M", benchmarkRate: "0.02",
    });
    expect((parseEventInput("DRAWDOWN", { date: "2026-05-08", amount: "1", tenor: "3M", benchmark_pct: "" }) as { benchmarkRate: string | null }).benchmarkRate).toBeNull();
    expect(parseEventInput("ROLLOVER", { drawdown_id: "d1", date: "2026-06-08", benchmark_pct: "2.1" })).toEqual({
      type: "ROLLOVER", drawdownId: "d1", date: "2026-06-08", benchmarkRate: "0.021",
    });
    expect(parseEventInput("RATE", { drawdown_id: "d1", period_start: "2026-05-08", benchmark_pct: "2.25" })).toEqual({
      type: "RATE", drawdownId: "d1", periodStart: "2026-05-08", benchmarkRate: "0.0225",
    });
    expect(parseEventInput("REPAYMENT", { drawdown_id: "d1", date: "2026-06-08", amount: "400000000" })).toEqual({
      type: "REPAYMENT", drawdownId: "d1", date: "2026-06-08", principal: "400000000",
    });
    expect(parseEventInput("INTEREST_PAYMENT", { drawdown_id: "d1", period_start: "2026-05-08", date: "2026-06-10", amount: "1205555.5556" })).toEqual({
      type: "INTEREST_PAYMENT", drawdownId: "d1", periodStart: "2026-05-08", date: "2026-06-10", amount: "1205555.5556",
    });
  });

  it.each([
    ["jumlah memakai koma", "DRAWDOWN", { date: "2026-05-08", amount: "1,5", tenor: "1M" }, /jumlah/i],
    ["jumlah eksponen", "DRAWDOWN", { date: "2026-05-08", amount: "1e3", tenor: "1M" }, /jumlah/i],
    ["pelunasan dengan lebih dari empat desimal", "REPAYMENT", { drawdown_id: "d1", date: "2026-06-08", amount: "399999999.99996" }, /jumlah/i],
    ["rate dengan lebih dari enam desimal", "RATE", { drawdown_id: "d1", period_start: "2026-05-08", benchmark_pct: "2.1234567" }, /rate/i],
    ["jumlah nol", "DRAWDOWN", { date: "2026-05-08", amount: "0", tenor: "1M" }, /jumlah/i],
    ["jumlah kosong", "REPAYMENT", { drawdown_id: "d1", date: "2026-05-08", amount: "" }, /jumlah/i],
    ["tenor tidak dikenal", "DRAWDOWN", { date: "2026-05-08", amount: "1", tenor: "2M" }, /tenor/i],
    ["tanggal 30 Februari", "REPAYMENT", { drawdown_id: "d1", date: "2026-02-30", amount: "1" }, /tanggal/i],
    ["tanggal berformat lain", "REPAYMENT", { drawdown_id: "d1", date: "08/05/2026", amount: "1" }, /tanggal/i],
    ["rate memakai koma", "RATE", { drawdown_id: "d1", period_start: "2026-05-08", benchmark_pct: "2,5" }, /rate/i],
    ["rate kosong pada input rate", "RATE", { drawdown_id: "d1", period_start: "2026-05-08", benchmark_pct: "" }, /rate/i],
    ["rate di atas 50 persen", "ROLLOVER", { drawdown_id: "d1", date: "2026-06-08", benchmark_pct: "51" }, /rate/i],
    ["tanpa drawdown", "ROLLOVER", { drawdown_id: "", date: "2026-06-08" }, /drawdown/i],
    ["jenis transaksi tidak dikenal", "WITHDRAW" as never, { date: "2026-06-08" }, /jenis/i],
  ])("menolak: %s", (_name, type, raw, message) => {
    expect(() => parseEventInput(type as never, raw)).toThrow(message);
  });
});
