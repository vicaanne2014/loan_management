import { describe, expect, it, vi } from "vitest";
import { createFakeDb } from "@/lib/testing/fake-supabase";
import { holder } from "@/lib/testing/mocks";
import { MENU } from "@/lib/rbac";
import { loadOutsideRows } from "@/app/(app)/intercompany/summarize/outside";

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
const load = (role: Parameters<typeof loadOutsideRows>[0], f: { ccy?: string; q?: string } = {}) => loadOutsideRows(role, f, "2026-06-10");

describe("menu intercompany", () => {
  const hrefs = MENU.find((m) => m.key === "intercompany")!.items!.map((i) => i.href);
  it("hanya Rekap Antar Anak yang tampil", () => {
    expect(hrefs).toContain("/intercompany/subsidiary-loans");
    expect(hrefs).not.toContain("/intercompany/external");
  });
});

describe("baris di luar PAMA pada Ringkasan Fasilitas", () => {
  it("diambil dari rekap antar anak, bukan tabel lama", async () => {
    seed();
    const rows = await load("TREASURY_ADMIN");
    expect(rows.map((r) => r.id).sort()).toEqual(["a", "b"]);
    expect(rows.find((r) => r.id === "a")).toMatchObject({
      lender: "PT Satu", borrower: "PT Dua", currency: "USD", plafond: "1000.0000", outstanding: "250.0000",
      undrawn: "750.0000", utilization: 25, maturity: "2026-07-10", days: 30,
    });
  });

  it("mengikuti filter mata uang dan pencarian", async () => {
    seed();
    expect((await load("AUDITOR", { ccy: "IDR" })).map((r) => r.id)).toEqual(["b"]);
    expect((await load("AUDITOR", { q: "TIGA" })).map((r) => r.id)).toEqual(["b"]);
  });

  it("tidak ditampilkan kepada PIC Invoice", async () => {
    seed();
    expect(await load("PIC_INVOICE")).toEqual([]);
  });
});
