import { describe, expect, it, vi } from "vitest";
import { createFakeDb } from "@/lib/testing/fake-supabase";
import { holder } from "@/lib/testing/mocks";
import { MENU } from "@/lib/rbac";
import { loadSubsidiaryRows } from "@/app/(app)/intercompany/subsidiary-loans/store";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", async () => (await import("@/lib/testing/mocks")).supabaseMock);

const row = (id: string, over: Record<string, unknown> = {}) => ({
  id, lender_name: "PT Satu", borrower_name: "PT Dua", lender_key: "pt satu", borrower_key: "pt dua", currency_code: "USD",
  plafond_amount: "1000.0000", outstanding_amount: "250.0000", maturity_date: "2026-07-10", ...over,
});
const seed = () => (holder.db = createFakeDb({
  subsidiary_loan_summary: [row("a"), row("b", { lender_name: "PT Tiga", lender_key: "pt tiga", currency_code: "IDR" })],
  external_facility: [{ id: "lama", lender_name: "PT Lama", borrower_name: "PT Lama 2", agreement_number: "X", currency_code: "USD", plafond_amount: "9", outstanding_amount: "1", is_deleted: false }],
}));

describe("menu intercompany", () => {
  const hrefs = MENU.find((m) => m.key === "intercompany")!.items!.map((i) => i.href);
  it("hanya Rekap Antar Anak yang tampil", () => {
    expect(hrefs).toContain("/intercompany/subsidiary-loans");
    expect(hrefs).not.toContain("/intercompany/external");
  });
});

describe("data rekap antar anak tetap utuh setelah keluar dari Fasilitas", () => {
  it("diambil dari rekap antar anak, bukan tabel lama, dengan nilai yang sama", async () => {
    seed();
    const rows = await loadSubsidiaryRows();
    expect(rows.map((r) => r.id).sort()).toEqual(["a", "b"]);
    expect(rows.find((r) => r.id === "a")).toMatchObject({
      lender_name: "PT Satu", borrower_name: "PT Dua", currency_code: "USD",
      plafond_amount: "1000.0000", outstanding_amount: "250.0000", maturity_date: "2026-07-10",
    });
    expect(rows.find((r) => r.id === "b")).toMatchObject({ lender_name: "PT Tiga", currency_code: "IDR" });
    expect(rows.map((r) => r.lender_name)).not.toContain("PT Lama");
  });
});
