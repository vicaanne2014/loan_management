import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeDb } from "@/lib/testing/fake-supabase";
import { configRows, holder } from "@/lib/testing/mocks";
import { rolloverTranche } from "@/lib/jobs";
import { previewTransaction } from "@/lib/data/txn";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", async () => (await import("@/lib/testing/mocks")).supabaseMock);

function seed(endDate: string) {
  const facility = {
    id: "f1", status: "EXPIRED", currency_code: "USD", start_date: "2020-06-30", end_date: endDate, interest_period_months: 3,
    benchmark_type: "TERM_SOFR", margin_rate: "0.011", plafond_amount: "100000000", undrawn_amount: "90000000",
  };
  holder.db = createFakeDb({
    system_configuration: configRows,
    v_facility_position: [facility],
    loan_facility: [facility],
    v_tranche_position: [{
      id: "t1", facility_id: "f1", tranche_no: 1, drawdown_amount: "10000000", outstanding_principal: "10000000", status: "OPEN",
      disbursement_date: "2024-03-13", last_period_start: "2024-06-13", last_period_end: "2024-09-13", benchmark_type: "TERM_SOFR", margin_rate: "0.015",
    }],
    facility_amendment: [{ facility_id: "f1", amendment_no: 1, amendment_type: "BENCHMARK", effective_from: "2023-06-15", old_benchmark_type: "LIBOR", new_benchmark_type: "TERM_SOFR" }],
    reference_rate: [{ benchmark_type: "TERM_SOFR", rate_based_date: "2024-09-11", tenor_3m: "0.05", is_deleted: false }],
  });
}

describe("AC-4 peringatan pada tombol rollover", () => {
  beforeEach(() => seed("2024-10-31"));

  it("pesan rollover memuat peringatan bila periode melewati akhir fasilitas", async () => {
    const message = await rolloverTranche(null, "t1");
    expect(message).toMatch(/melewati akhir fasilitas 2024-10-31/);
    expect(holder.db!.tables.loan_transaction).toHaveLength(1);
  });

  it("tidak memberi peringatan bila periode di dalam masa fasilitas", async () => {
    seed("2027-06-30");
    expect(await rolloverTranche(null, "t1")).not.toMatch(/melewati/);
  });
});

describe("AC-2 label benchmark pada pratinjau", () => {
  beforeEach(() => seed("2027-06-30"));

  it("melaporkan benchmark yang berlaku pada tanggal awal", async () => {
    const p = await previewTransaction({ facilityId: "f1", txnType: "DRAWDOWN", disbursementDate: "2023-06-14", days: 92, drawdownAmount: "1", manualRate: { rate: "0.05", rateBasedDate: "2023-06-12" } });
    expect(p.facility?.benchmark).toBe("LIBOR");
  });
});
