import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeDb } from "@/lib/testing/fake-supabase";
import { configRows, holder } from "@/lib/testing/mocks";
import { previewTransaction, verifyTransaction, type TxnInput } from "@/lib/data/txn";
import type { Session } from "@/lib/session";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", async () => (await import("@/lib/testing/mocks")).supabaseMock);

const facility = {
  id: "f1", agreement_number: "234004", status: "ACTIVE", currency_code: "USD", facility_type: "REVOLVING",
  start_date: "2020-06-30", end_date: "2027-06-30", benchmark_type: "TERM_SOFR", margin_rate: "0.011",
  plafond_amount: "150000000", undrawn_amount: "140000000",
};

const amendments = [
  { facility_id: "f1", amendment_no: 1, amendment_type: "MARGIN_RATE", effective_from: "2024-07-16", old_margin_rate: "0.015", new_margin_rate: "0.011" },
  { facility_id: "f1", amendment_no: 2, amendment_type: "AMOUNT", effective_from: "2026-01-01", old_plafond_amount: "100000000", new_plafond_amount: "150000000" },
];

const tranche = {
  id: "t1", facility_id: "f1", tranche_no: 1, drawdown_amount: "10000000", disbursement_date: "2024-03-13",
  benchmark_type: "TERM_SOFR", margin_rate: "0.015", outstanding_principal: "10000000", status: "OPEN",
};

function seed(over: { facility?: object; transactions?: object[] } = {}) {
  holder.db = createFakeDb({
    system_configuration: configRows,
    v_facility_position: [{ ...facility, ...over.facility }],
    v_tranche_position: [tranche],
    facility_amendment: amendments,
    transaction_allocation: [],
    loan_transaction: (over.transactions ?? []) as Record<string, unknown>[],
    reference_rate: [],
  });
}

const manualRate = { rate: "0.05", rateBasedDate: "2024-01-01" };
const input = (over: Partial<TxnInput>): TxnInput => ({
  facilityId: "f1", txnType: "ROLLOVER", trancheId: "t1", disbursementDate: "2024-09-13", days: 91, manualRate, ...over,
});
const drawdown = (date: string, amount = "1000000") =>
  input({ txnType: "DRAWDOWN", trancheId: null, disbursementDate: date, drawdownAmount: amount, days: 92 });

describe("AC-2 margin dan benchmark yang berlaku pada tanggal awal periode", () => {
  beforeEach(() => seed());

  it("rollover sesudah tanggal berlaku memakai margin baru", async () => {
    const p = await previewTransaction(input({}));
    expect(p.marginRate).toBe("0.011");
    expect(p.calc?.interest).toBe("154194.4444");
  });

  it("rollover sebelum tanggal berlaku memakai margin lama", async () => {
    const p = await previewTransaction(input({ disbursementDate: "2024-06-13", days: 92 }));
    expect(p.marginRate).toBe("0.015");
  });

  it("drawdown sebelum amandemen berlaku tidak memakai margin baru", async () => {
    const p = await previewTransaction(drawdown("2024-07-15"));
    expect(p.marginRate).toBe("0.015");
  });

  it("periode baru pada tanggal berlaku memakai benchmark baru", async () => {
    holder.db!.tables.facility_amendment.push({
      facility_id: "f1", amendment_no: 3, amendment_type: "BENCHMARK", effective_from: "2024-09-13",
      old_benchmark_type: "LIBOR", new_benchmark_type: "TERM_SOFR",
    });
    expect((await previewTransaction(input({}))).benchmarkType).toBe("TERM_SOFR");
    expect((await previewTransaction(input({ disbursementDate: "2024-06-13", days: 92 }))).benchmarkType).toBe("LIBOR");
  });

  it("settlement pada periode berjalan memakai margin periode itu dan tidak mengubah barisnya", async () => {
    const posted = {
      id: "p1", facility_id: "f1", tranche_id: "t1", is_period_row: true, status: "POSTED", is_deleted: false,
      disbursement_date: "2024-09-13", margin_rate: "0.015", benchmark_type: "TERM_SOFR", interest_amount: "164305.5556", line_no: 1,
    };
    seed({ transactions: [posted] });
    const p = await previewTransaction(input({ txnType: "SETTLEMENT", settlementPrincipal: "2000000", days: 30 }));
    expect(p.marginRate).toBe("0.015");
    expect(holder.db!.tables.loan_transaction).toEqual([posted]);
  });

  it("menolak verifikasi draft yang marginnya tidak lagi berlaku", async () => {
    seed({
      transactions: [{
        id: "d1", facility_id: "f1", tranche_id: "t1", txn_type: "ROLLOVER", status: "DRAFT", is_deleted: false, is_period_row: true,
        disbursement_date: "2024-09-13", days: 91, drawdown_amount: "0", settlement_principal: "0", benchmark_rate: "0.05",
        rate_based_date: "2024-01-01", margin_rate: "0.015", benchmark_type: "TERM_SOFR", line_no: 2,
      }],
    });
    const s = { user: { id: "u1", full_name: "Penguji" }, role: "TREASURY_ADMIN" } as unknown as Session & { role: string };
    await expect(verifyTransaction(s, "d1")).rejects.toThrow(/margin/i);
    expect(holder.db!.tables.loan_transaction[0].status).toBe("DRAFT");
  });
});

describe("AC-3 batas drawdown memakai plafon yang berlaku", () => {
  beforeEach(() => seed());

  it("menolak penarikan di atas plafon lama sebelum amandemen berlaku", async () => {
    const p = await previewTransaction(drawdown("2025-12-31", "95000000"));
    expect(p.facility?.available).toBe("90000000.0000");
    expect(p.errors.join(" ")).toMatch(/melebihi/);
  });

  it("memakai plafon baru mulai tanggal berlaku", async () => {
    const p = await previewTransaction(drawdown("2026-01-01", "95000000"));
    expect(p.facility?.available).toBe("140000000.0000");
    expect(p.ok).toBe(true);
  });

  it("tetap mengurangi drawdown tertunda", async () => {
    seed({ transactions: [{ id: "d9", facility_id: "f1", txn_type: "DRAWDOWN", status: "DRAFT", is_deleted: false, drawdown_amount: "5000000" }] });
    const p = await previewTransaction(drawdown("2025-12-31"));
    expect(p.facility?.available).toBe("85000000.0000");
  });
});

describe("AC-4 rollover setelah fasilitas berakhir", () => {
  const expired = { status: "EXPIRED", end_date: "2024-08-31" };

  it("mengizinkan rollover pada fasilitas kadaluarsa dengan peringatan", async () => {
    seed({ facility: expired });
    const p = await previewTransaction(input({}));
    expect(p.ok).toBe(true);
    expect(p.warnings.join(" ")).toMatch(/akhir fasilitas/);
  });

  it("memperingatkan periode yang mulai sebelum dan selesai sesudah akhir fasilitas", async () => {
    seed({ facility: { end_date: "2024-10-31" } });
    const p = await previewTransaction(input({}));
    expect(p.ok).toBe(true);
    expect(p.warnings.join(" ")).toMatch(/akhir fasilitas/);
  });

  it("tidak memperingatkan periode yang selesai tepat pada akhir fasilitas", async () => {
    seed({ facility: { end_date: "2024-12-13" } });
    const p = await previewTransaction(input({}));
    expect(p.warnings.join(" ")).not.toMatch(/akhir fasilitas/);
  });

  it("menolak drawdown baru pada fasilitas kadaluarsa", async () => {
    seed({ facility: expired });
    const p = await previewTransaction(drawdown("2024-09-13"));
    expect(p.ok).toBe(false);
    expect(p.errors.join(" ")).toMatch(/EXPIRED/);
  });

  it.each(["CLOSED", "CANCELLED", "DRAFT"])("menolak rollover pada fasilitas %s", async (status) => {
    seed({ facility: { status } });
    const p = await previewTransaction(input({}));
    expect(p.ok).toBe(false);
  });
});
