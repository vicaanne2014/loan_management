import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeDb } from "@/lib/testing/fake-supabase";
import { holder } from "@/lib/testing/mocks";
import { buildJournal, type JournalSource } from "@/lib/calc/journal";
import { INTEGRATION_EXAMPLES } from "@/lib/integration-examples";
import { bapiJournalSchema, INTEGRATION_CONTRACTS } from "@/lib/schemas/integration";
import { listJournalContracts, loadJournalSource } from "@/lib/data/journal-sources";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", async () => (await import("@/lib/testing/mocks")).supabaseMock);

const base: JournalSource = {
  module: "BANK_CASH", agreementNumber: "BNK-1", counterparty: "Bank Contoh", currency: "IDR",
  startDate: "2026-01-15", initialPlafond: "1000000000.0000", amendments: [],
};

const amended: JournalSource = {
  ...base,
  amendments: [
    { amendmentNo: 3, effectiveFrom: "2026-09-01", newPlafond: null, changed: ["MARGIN"] },
    { amendmentNo: 1, effectiveFrom: "2026-03-01", newPlafond: "1500000000.2500", changed: ["PLAFOND"] },
    { amendmentNo: 2, effectiveFrom: "2026-06-01", newPlafond: null, changed: ["TENOR"] },
    { amendmentNo: 4, effectiveFrom: "2026-10-01", newPlafond: "750000000.0000", changed: ["PLAFOND"] },
  ],
};

describe("buildJournal", () => {
  it("builds a balanced new contract journal for every module", () => {
    for (const kind of ["BANK_CASH", "BANK_NONCASH", "INTERCOMPANY"] as const) {
      const j = buildJournal({ ...base, module: kind }, null)!;
      expect(bapiJournalSchema.parse(j)).toEqual(j);
      expect(j.trigger).toBe("NEW_CONTRACT");
      expect(j.example).toBe(true);
      expect(j.posted).toBe(false);
      expect(j.documentHeader.postingDate).toBe("2026-01-15");
      expect(j.lines.map((l) => l.debitCredit)).toEqual(["D", "C"]);
      expect(j.lines[0].amount).toBe("1000000000.00");
      expect(j.lines[1].amount).toBe(j.lines[0].amount);
      expect(j.lines.every((l) => l.glAccount.startsWith("GL-PLACEHOLDER-"))).toBe(true);
    }
  });

  it("books intercompany as receivable and bank facilities as payable", () => {
    expect(buildJournal({ ...base, module: "INTERCOMPANY" }, null)!.lines[0].glAccount).toBe("GL-PLACEHOLDER-PIUTANG-INTERCOMPANY");
    expect(buildJournal(base, null)!.lines[1].glAccount).toBe("GL-PLACEHOLDER-UTANG-BANK");
    expect(buildJournal({ ...base, module: "BANK_NONCASH" }, null)!.lines[0].glAccount).toBe("GL-PLACEHOLDER-KOMITMEN-NONCASH");
  });

  it("keeps large amounts and four decimals exact", () => {
    expect(buildJournal({ ...base, initialPlafond: "9999999999999999999.9999" }, null)!.lines[0].amount).toBe("9999999999999999999.9999");
    expect(buildJournal({ ...base, initialPlafond: "1000000000000000000000.0000" }, null)!.lines[0].amount).toBe("1000000000000000000000.00");
  });

  it("shows the plafond before and after each amendment in number order", () => {
    const pick = (no: number) => {
      const j = buildJournal(amended, no)!;
      expect(bapiJournalSchema.parse(j)).toEqual(j);
      return [j.source.plafondBefore, j.source.plafondAfter, j.lines[0].amount, j.documentHeader.postingDate, j.source.changedTerms.join()];
    };
    expect(pick(1)).toEqual(["1000000000.00", "1500000000.25", "1500000000.25", "2026-03-01", "PLAFOND"]);
    expect(pick(2)).toEqual(["1500000000.25", "1500000000.25", "1500000000.25", "2026-06-01", "TENOR"]);
    expect(pick(3)).toEqual(["1500000000.25", "1500000000.25", "1500000000.25", "2026-09-01", "MARGIN"]);
    expect(pick(4)).toEqual(["1500000000.25", "750000000.00", "750000000.00", "2026-10-01", "PLAFOND"]);
  });

  it("builds nothing for an amendment that does not exist", () => {
    expect(buildJournal(amended, 9)).toBeNull();
    expect(buildJournal(base, 1)).toBeNull();
  });
});

describe("integration contracts", () => {
  it("has seven contracts and every example passes its own schema", () => {
    expect(INTEGRATION_CONTRACTS.map((c) => c.key)).toEqual(["noi", "otcInvoice", "sapPaymentStatus", "bapiJournal", "sapMaster", "smtpReminder", "scheduledResults"]);
    for (const c of INTEGRATION_CONTRACTS) {
      const example = INTEGRATION_EXAMPLES[c.key];
      expect(c.schema.parse(example)).toEqual(example);
    }
  });

  it("rejects a missing field, an unknown field and a numeric amount", () => {
    for (const c of INTEGRATION_CONTRACTS) {
      const example = INTEGRATION_EXAMPLES[c.key] as Record<string, unknown>;
      const [first] = Object.keys(example);
      expect(c.schema.safeParse({ ...example, [first]: undefined }).success).toBe(false);
      expect(c.schema.safeParse({ ...example, extra: 1 }).success).toBe(false);
    }
    const j = buildJournal(base, null)!;
    expect(bapiJournalSchema.safeParse({ ...j, lines: [{ ...j.lines[0], amount: 5 }, j.lines[1]] }).success).toBe(false);
    expect(bapiJournalSchema.safeParse({ ...j, lines: [{ ...j.lines[0], amount: "1.00" }, j.lines[1]] }).success).toBe(false);
  });
});

const CASH = "11111111-1111-4111-8111-111111111111";
const NONCASH = "22222222-2222-4222-8222-222222222222";
const ICL = "33333333-3333-4333-8333-333333333333";
const other = (n: number) => `${n}${n}${n}${n}${n}${n}${n}${n}-4444-4444-8444-444444444444`;

const cash = (id: string, patch: Record<string, unknown> = {}) => ({
  id, agreement_number: `BNK-${id.slice(0, 2)}`, currency_code: "IDR", plafond_amount: "1000.0000", start_date: "2026-01-01",
  status: "ACTIVE", is_deleted: false, bank: { name: "Bank Contoh" }, ...patch,
});
const icl = (id: string, patch: Record<string, unknown> = {}) => ({
  id, agreement_number: `ICL-${id.slice(0, 2)}`, currency_code: "USD", initial_plafond_amount: "500.0000", plafond_amount: "900.0000", start_date: "2025-01-01",
  status: "ACTIVE", is_deleted: false, related_party: { party_name: "Anak Contoh" }, ...patch,
});

describe("journal sources", () => {
  beforeEach(() => {
    holder.db = createFakeDb({
      bank_cash_facility: [cash(CASH), cash(other(4), { status: "DRAFT" }), cash(other(5), { status: "CANCELLED" }), cash(other(6), { is_deleted: true }), cash(other(7), { status: "CLOSED" })],
      bank_noncash_agreement: [cash(NONCASH), cash(other(8), { status: "DRAFT" })],
      loan_facility: [icl(ICL), icl(other(9), { status: "DRAFT" }), icl(other(1), { status: "CANCELLED" }), icl(other(2), { status: "EXPIRED" })],
      bank_cash_amendment: [
        { id: "a1", facility_id: CASH, amendment_no: 1, effective_from: "2026-02-01", amendment_types: ["PLAFOND", "TENOR"], new_plafond: "2000.0000" },
        { id: "a2", facility_id: other(7), amendment_no: 2, effective_from: "2026-02-01", amendment_types: ["TENOR"], new_plafond: null },
      ],
      facility_amendment: [
        { id: "b1", facility_id: ICL, amendment_no: 1, effective_from: "2025-06-01", amendment_type: "AMOUNT", new_plafond_amount: "900.0000" },
      ],
    });
  });

  it("lists only confirmed contracts that are not deleted", async () => {
    const keys = (await listJournalContracts()).map((c) => c.key);
    expect(keys.sort()).toEqual([`cash:${CASH}`, `cash:${other(7)}`, `icl:${other(2)}`, `icl:${ICL}`, `noncash:${NONCASH}`].sort());
  });

  it("loads a source with its own amendments only", async () => {
    const c = (await loadJournalSource(`cash:${CASH}`))!;
    expect(c.module).toBe("BANK_CASH");
    expect(c.amendments).toEqual([{ amendmentNo: 1, effectiveFrom: "2026-02-01", newPlafond: "2000.0000", changed: ["PLAFOND", "TENOR"] }]);
    expect(buildJournal(c, 2)).toBeNull();
    const i = (await loadJournalSource(`icl:${ICL}`))!;
    expect(i.initialPlafond).toBe("500.0000");
    expect(i.counterparty).toBe("Anak Contoh");
    expect(i.amendments).toEqual([{ amendmentNo: 1, effectiveFrom: "2025-06-01", newPlafond: "900.0000", changed: ["AMOUNT"] }]);
    expect((await loadJournalSource(`noncash:${NONCASH}`))!.amendments).toEqual([]);
  });

  it("gives nothing for draft, cancelled, deleted, unknown and malformed identifiers", async () => {
    const keys = [
      `cash:${other(4)}`, `cash:${other(5)}`, `cash:${other(6)}`, `noncash:${other(8)}`, `icl:${other(9)}`, `icl:${other(1)}`,
      `cash:${NONCASH}`, `cash:${other(3)}`, "cash:bukan-uuid", "lain:" + CASH, CASH, "", `cash:${CASH}:x`,
    ];
    for (const key of keys) expect(await loadJournalSource(key), key).toBeNull();
  });

  it("reports a failed read instead of an empty list", async () => {
    holder.db!.failNext("loan_facility", "select", "jaringan putus");
    await expect(listJournalContracts()).rejects.toThrow("jaringan putus");
  });

  it("writes nothing", async () => {
    const before = structuredClone(holder.db!.tables);
    await listJournalContracts();
    await loadJournalSource(`cash:${CASH}`);
    expect(holder.db!.tables).toEqual(before);
  });
});
