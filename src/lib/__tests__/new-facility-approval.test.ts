import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeDb } from "@/lib/testing/fake-supabase";
import { configRows, holder } from "@/lib/testing/mocks";
import { createFacility } from "@/app/(app)/intercompany/actions";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", async () => (await import("@/lib/testing/mocks")).supabaseMock);
vi.mock("@/lib/session", async () => (await import("@/lib/testing/mocks")).sessionMock);
vi.mock("next/navigation", async () => (await import("@/lib/testing/mocks")).navigationMock);
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/jobs", () => ({ runJob: async () => "", rolloverTranche: async () => "" }));

const key = "11111111-1111-1111-1111-111111111111";
const staged = ["BORROWING_APPROVAL", "BOC_APPROVAL", "AGREEMENT"].map((category, i) => ({
  id: `s${i}`, category, entity_type: "STAGING", entity_id: key, is_deleted: false, is_locked: false,
}));

function form() {
  const fd = new FormData();
  Object.entries({
    draftKey: key, borrowing_ok: "on", boc_ok: "on", policy_ack: "on", intent: "activate", agreement_number: "ICL-UJI-1",
    related_party_id: "p1", facility_type: "REVOLVING", currency_code: "USD", plafond_amount: "1000", start_date: "2026-01-01",
    end_date: "2028-01-01", benchmark_type: "TERM_SOFR", margin_pct: "1.50",
  }).forEach(([k, v]) => fd.set(k, v));
  return fd;
}

const rows = (table: string) => holder.db!.tables[table] ?? [];
const stagedState = () => rows("attachment").map((a) => [a.entity_type, a.entity_id, a.is_locked, a.is_deleted]);

describe("AC-7 fasilitas baru menyimpan kedua catatan approval", () => {
  beforeEach(() => {
    holder.db = createFakeDb({
      system_configuration: configRows,
      related_party: [{ id: "p1", is_active: true, segment: "MINING_CONTRACTOR", party_type: "SUBSIDIARY" }],
      attachment: structuredClone(staged),
    });
  });

  it("menyimpan Borrowing dan BoC, pengakuan kebijakan hanya pada BoC", async () => {
    await expect(createFacility(undefined, form())).rejects.toThrow(/REDIRECT/);
    expect(rows("facility_approval").map((r) => [r.gate_type, r.is_fulfilled, r.policy_ack])).toEqual([
      ["BORROWING", true, false], ["BOC", true, true],
    ]);
    expect(rows("loan_facility")).toHaveLength(1);
  });

  it.each([
    ["facility_approval", "insert"],
    ["attachment", "update"],
  ] as const)("galat pada %s tidak membuat fasilitas, lampiran tetap tersedia, dan coba ulang berhasil", async (table, op) => {
    holder.db!.failNext(table, op, "koneksi putus");
    const failed = await createFacility(undefined, form());
    expect(failed?.error).toMatch(/koneksi putus/);
    expect(rows("loan_facility")).toHaveLength(0);
    expect(rows("facility_approval")).toHaveLength(0);
    expect(stagedState()).toEqual(staged.map(() => ["STAGING", key, false, false]));

    await expect(createFacility(undefined, form())).rejects.toThrow(/REDIRECT/);
    expect(rows("loan_facility")).toHaveLength(1);
    expect(rows("facility_approval")).toHaveLength(2);
  });
});
