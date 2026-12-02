import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeDb } from "@/lib/testing/fake-supabase";
import { holder } from "@/lib/testing/mocks";
import { recordCashEvent, reverseCashEvent } from "@/app/(app)/bank-loans/cash/actions";
import { loadDetail } from "@/app/(app)/bank-loans/cash/store";
import { bankDueItems, bankSummary } from "@/lib/data/bank-cash-overview";
import { loadCashInputs } from "@/lib/data/bank-cash-load";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", async () => (await import("@/lib/testing/mocks")).supabaseMock);
vi.mock("@/lib/session", () => ({
  requirePermission: async () => ({ user: { id: "u1", full_name: "Penguji" }, role: "TREASURY_ADMIN", roleLabel: "Treasury Admin" }),
}));
vi.mock("next/navigation", async () => (await import("@/lib/testing/mocks")).navigationMock);
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/today", () => ({ today: () => "2026-06-20" }));

const facilityRow = {
  id: "f1", bank_id: "b1", agreement_number: "BNK-1", currency_code: "IDR", facility_type: "REVOLVING", plafond_amount: "1000000000.0000",
  start_date: "2026-01-01", end_date: "2028-12-31", margin_1m: "0.01500000", margin_3m: null, margin_6m: null, arrangement_fee: "0.0000",
  fee_basis: "UNDRAWN", fee_tiers: { UNDRAWN: [{ minRatio: "0", rate: "0.001" }] }, fee_payment_days: ["05-25"], status: "ACTIVE",
  borrowing_approval_ok: true, boc_approval_ok: true, is_deleted: false, bank: { name: "Bank A" },
};
const event = (seq: number, extra: Record<string, unknown>) => ({
  id: `e${seq}`, facility_id: "f1", seq, drawdown_id: null, amount: null, tenor: null, benchmark_rate: null, period_start: null, reverses_event_id: null, ...extra,
});
const drawn = event(1, { event_type: "DRAWDOWN", event_date: "2026-05-08", amount: "400000000.0000", tenor: "1M", benchmark_rate: "0.02000000" });

const rows = (table: string) => holder.db!.tables[table] ?? [];
const form = (values: Record<string, string>) => {
  const fd = new FormData();
  Object.entries(values).forEach(([k, v]) => fd.set(k, v));
  return fd;
};
async function outcome(run: Promise<unknown>) {
  try {
    await run;
    return { ok: null, err: null };
  } catch (e) {
    const m = /^REDIRECT (.+)$/.exec(e instanceof Error ? e.message : "");
    if (!m) throw e;
    const u = new URL(m[1], "http://x");
    return { ok: u.searchParams.get("ok"), err: u.searchParams.get("err") };
  }
}
const seed = (events: Record<string, unknown>[] = [drawn]) =>
  (holder.db = createFakeDb({ bank: [{ id: "b1", name: "Bank A", is_deleted: false }], bank_cash_facility: [facilityRow], bank_cash_event: events }));

beforeEach(() => seed());

describe("AC-3 periode otomatis di layar dan aksi", () => {
  it("detail menandai periode otomatis dan tidak menyimpan baris baru", async () => {
    const d = await loadDetail("f1", "2026-06-20");
    const periods = d!.replay.drawdowns[0].periods;
    expect(periods.map((p) => [p.start, p.status, p.automatic])).toEqual([["2026-05-08", "MATURED", false], ["2026-06-08", "WAITING_RATE", true]]);
    expect(periods[0]).toMatchObject({ owes: true, interestOwed: "1205555.5556" });
    expect(d!.events).toHaveLength(1);
    expect(rows("bank_cash_event")).toHaveLength(1);
  });

  it("rate untuk periode otomatis bisa disimpan lewat form dan terbaca pada pemuatan berikutnya", async () => {
    const r = await outcome(recordCashEvent(form({ facility_id: "f1", type: "RATE", seen: "1", drawdown_id: "e1", period_start: "2026-06-08", benchmark_pct: "2.1" })));
    expect(r.ok).toBeTruthy();
    expect(rows("bank_cash_event").at(-1)).toMatchObject({ event_type: "RATE", event_date: "2026-06-08", benchmark_rate: "0.021" });
    const periods = (await loadDetail("f1", "2026-06-20"))!.replay.drawdowns[0].periods;
    expect(periods[1]).toMatchObject({ benchmarkRate: "0.021", interest: "1200000.0000", status: "ACTIVE", automatic: true });
  });

  it("rate untuk periode otomatis berikutnya boleh diisi lebih dulu, dan tanggal yang bukan awal periode ditolak dengan pesan aturan", async () => {
    const early = await outcome(recordCashEvent(form({ facility_id: "f1", type: "RATE", seen: "1", drawdown_id: "e1", period_start: "2026-07-08", benchmark_pct: "2.1" })));
    expect(early.ok).toBeTruthy();
    const wrong = await outcome(recordCashEvent(form({ facility_id: "f1", type: "RATE", seen: "2", drawdown_id: "e1", period_start: "2026-07-09", benchmark_pct: "2.1" })));
    expect(wrong.err).toMatch(/Tidak ada periode yang mulai 2026-07-09/);
    expect(rows("bank_cash_event")).toHaveLength(2);
  });

  it("pelunasan terlambat ditolak sebelum rate periode otomatis diisi, lalu diterima dan bunga dihitung per hari", async () => {
    const refused = await outcome(recordCashEvent(form({ facility_id: "f1", type: "REPAYMENT", seen: "1", drawdown_id: "e1", date: "2026-06-18", amount: "400000000" })));
    expect(refused.err).toMatch(/menunggu rate/);
    expect(rows("bank_cash_event")).toHaveLength(1);
    await outcome(recordCashEvent(form({ facility_id: "f1", type: "RATE", seen: "1", drawdown_id: "e1", period_start: "2026-06-08", benchmark_pct: "2.1" })));
    const saved = await outcome(recordCashEvent(form({ facility_id: "f1", type: "REPAYMENT", seen: "2", drawdown_id: "e1", date: "2026-06-18", amount: "400000000" })));
    expect(saved.ok).toBeTruthy();
    const d = await loadDetail("f1", "2026-06-20");
    expect(d!.replay.outstanding).toBe("0.0000");
    expect(d!.replay.drawdowns[0].periods[1]).toMatchObject({ start: "2026-06-08", end: "2026-06-18", days: 10, interest: "400000.0000", status: "PAID" });
  });

  it("pelunasan lebih awal dari jatuh tempo periode normal tetap ditolak", async () => {
    seed([{ ...drawn, event_date: "2026-06-01" }]);
    const r = await outcome(recordCashEvent(form({ facility_id: "f1", type: "REPAYMENT", seen: "1", drawdown_id: "e1", date: "2026-06-10", amount: "400000000" })));
    expect(r.err).toMatch(/sebelum jatuh tempo periode berjalan/);
  });

  it("koreksi pelunasan terlambat mengembalikan periode otomatis ke panjang penuh", async () => {
    seed([drawn, event(2, { event_type: "RATE", event_date: "2026-06-08", drawdown_id: "e1", benchmark_rate: "0.02100000" }), event(3, { event_type: "REPAYMENT", event_date: "2026-06-18", drawdown_id: "e1", amount: "400000000.0000" })]);
    const r = await outcome(reverseCashEvent(form({ facility_id: "f1", event_id: "e3", seen: "3" })));
    expect(r.ok).toMatch(/Koreksi dicatat/);
    const d = await loadDetail("f1", "2026-06-20");
    expect(d!.replay.outstanding).toBe("400000000.0000");
    expect(d!.replay.drawdowns[0].periods[1]).toMatchObject({ end: "2026-07-08", status: "ACTIVE" });
  });

  it("Dashboard dan Jatuh Tempo membaca periode otomatis dari mesin yang sama", async () => {
    const inputs = await loadCashInputs();
    expect(bankSummary(inputs, "2026-06-20", "IDR")).toMatchObject({ outstanding: "400000000.0000", waitingRate: 1 });
    const items = bankDueItems(inputs, "2026-06-20");
    expect(items.find((i) => i.kind === "OWED_INTEREST")).toMatchObject({ due: "2026-06-08", amount: "1205555.5556" });
    expect(items.find((i) => i.kind === "PERIOD_END")).toMatchObject({ due: "2026-07-08", waitingRate: true, amount: null });
  });
});
