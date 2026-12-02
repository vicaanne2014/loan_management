import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeDb } from "@/lib/testing/fake-supabase";
import { holder } from "@/lib/testing/mocks";
import { deleteMaster } from "@/app/(app)/bank-loans/actions";
import BankLoansIndex from "@/app/(app)/bank-loans/page";
import { loadCashInputs, loadCashOverview } from "@/lib/data/bank-cash-load";
import { dashboardData } from "@/lib/data/dashboard";
import { REPORTS } from "@/lib/reports";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", async () => (await import("@/lib/testing/mocks")).supabaseMock);
vi.mock("@/lib/session", () => ({
  requirePermission: async () => ({ user: { id: "u1", full_name: "Penguji" }, role: "TREASURY_ADMIN", roleLabel: "Treasury Admin" }),
}));
vi.mock("next/navigation", async () => (await import("@/lib/testing/mocks")).navigationMock);
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/today", () => ({ today: () => "2026-06-10" }));

const facility = (id: string, over: Record<string, unknown> = {}) => ({
  id, bank_id: "b1", agreement_number: `AG-${id}`, currency_code: "IDR", facility_type: "REVOLVING", plafond_amount: "1000000000.0000",
  start_date: "2026-01-01", end_date: "2028-12-31", margin_1m: "0.01500000", margin_3m: null, margin_6m: null, fee_basis: "UNDRAWN",
  fee_tiers: { UNDRAWN: [{ minRatio: "0", rate: "0.001" }] }, fee_payment_days: ["05-25"], status: "ACTIVE", is_deleted: false,
  bank: { name: "Bank A" }, ...over,
});
const event = (id: string, facilityId: string, seq: number, extra: Record<string, unknown>) => ({
  id, facility_id: facilityId, seq, drawdown_id: null, amount: null, tenor: null, benchmark_rate: null, period_start: null, reverses_event_id: null, ...extra,
});
const drawn = (facilityId: string, id = `${facilityId}-e1`) =>
  event(id, facilityId, 1, { event_type: "DRAWDOWN", event_date: "2026-05-08", amount: "400000000.0000", tenor: "1M", benchmark_rate: "0.02000000" });
const month = (facilityId: string, monthEnd: string) => ({
  id: `m-${facilityId}-${monthEnd}`, facility_id: facilityId, month_end: monthEnd, fee_undrawn: "100.0000", fee_utilization: "50.0000", official_amount: "100.0000", adjustment_amount: "0.0000",
});

const seed = (tables: Record<string, Record<string, unknown>[]>) => (holder.db = createFakeDb(tables));
const run = async (id: string, filter: Record<string, string>) => {
  const def = REPORTS.find((r) => r.id === id)!;
  return { def, result: await def.run(filter) };
};
const masterForm = (id: string) => {
  const fd = new FormData();
  fd.set("table", "bank");
  fd.set("id", id);
  return fd;
};

beforeEach(() => {
  seed({ bank_cash_facility: [facility("f1")], bank_cash_event: [drawn("f1")] });
});

describe("AC-1 pemuat dan Dashboard", () => {
  it("memuat fasilitas yang tidak dihapus dengan transaksinya", async () => {
    seed({
      bank_cash_facility: [facility("f1"), facility("gone", { is_deleted: true }), facility("f2")],
      bank_cash_event: [drawn("f1"), drawn("gone"), drawn("f2")],
    });
    const inputs = await loadCashInputs();
    expect(inputs.map((i) => i.row.id)).toEqual(["f1", "f2"]);
    expect(inputs[0].events.map((e) => e.id)).toEqual(["f1-e1"]);
  });

  it("memuat semua transaksi dan snapshot walau melewati batas 1000 baris per permintaan", async () => {
    const facilities = Array.from({ length: 30 }, (_, i) => facility(`g${String(i).padStart(2, "0")}`));
    const events = facilities.flatMap((f) => Array.from({ length: 40 }, (_, n) => event(`${f.id}-e${n + 1}`, f.id, n + 1, { event_type: n === 0 ? "DRAWDOWN" : "RATE", event_date: "2026-05-08" })));
    const months = facilities.flatMap((f) => Array.from({ length: 40 }, (_, n) => month(f.id, `${2020 + Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, "0")}-28`)));
    seed({ bank_cash_facility: facilities, bank_cash_event: events, bank_cash_fee_month: months });
    const inputs = await loadCashInputs();
    expect(inputs).toHaveLength(30);
    expect(inputs.every((i) => i.events.length === 40)).toBe(true);
    const overview = await loadCashOverview();
    expect(overview.months).toHaveLength(1200);
  });

  it("tanpa fasilitas, pemuat mengembalikan daftar kosong", async () => {
    seed({});
    expect(await loadCashInputs()).toEqual([]);
    expect(await loadCashOverview()).toEqual({ inputs: [], months: [] });
  });

  it("widget bank memakai data bank cash dan mengabaikan tabel bank_loan lama", async () => {
    seed({
      bank_cash_facility: [facility("f1")],
      bank_cash_event: [drawn("f1")],
      bank_loan: [{ id: "old", agreement_number: "OLD-1", currency_code: "IDR", limit_amount: "9999999999.0000", status: "ACTIVE", is_deleted: false, bank: { name: "Lama" }, bank_repayment_schedule: [] }],
    });
    const d = await dashboardData("IDR");
    expect(d.bank).toMatchObject({ count: 1, outstanding: "400000000.0000", undrawn: "600000000.0000", waitingRate: 1 });
    expect(d.bank.next).toMatchObject({ date: "2026-06-08", name: "Bank A", facilityId: "f1" });
  });

  it("USD tidak ikut ketika Dashboard IDR dihitung", async () => {
    seed({ bank_cash_facility: [facility("f1"), facility("usd", { currency_code: "USD" })], bank_cash_event: [drawn("f1"), drawn("usd")] });
    expect((await dashboardData("IDR")).bank.count).toBe(1);
    expect((await dashboardData("USD")).bank.count).toBe(1);
  });
});

describe("AC-3 laporan", () => {
  it("RPT-09 mewajibkan mata uang dan hanya memuat satu mata uang", async () => {
    seed({
      bank_cash_facility: [facility("f1"), facility("usd", { currency_code: "USD" })],
      bank_cash_event: [drawn("f1"), drawn("usd")],
      bank_cash_fee_month: [month("f1", "2026-05-31")],
    });
    const { def, result } = await run("RPT-09", { ccy: "IDR" });
    expect(def.required).toEqual(["ccy"]);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({ agreement: "AG-f1", outstanding: "400000000.0000", feeMonth: "2026-05-31", feeOfficial: "100.0000" });
  });

  it("RPT-16 memuat snapshot bulan sesuai mata uang dan rentang, tanpa fasilitas yang dihapus", async () => {
    seed({
      bank_cash_facility: [facility("f1"), facility("usd", { currency_code: "USD" }), facility("gone", { is_deleted: true })],
      bank_cash_event: [],
      bank_cash_fee_month: [month("f1", "2026-04-30"), month("f1", "2026-05-31"), month("usd", "2026-05-31"), month("gone", "2026-05-31")],
    });
    const { def, result } = await run("RPT-16", { ccy: "IDR", from: "2026-05-01", to: "2026-05-31" });
    expect(def.required).toEqual(["ccy"]);
    expect(result.rows.map((r) => [r.agreement, r.month])).toEqual([["AG-f1", "2026-05-31"]]);
  });

  it("laporan yang dipanggil tanpa mata uang, misalnya lewat ekspor langsung, kosong dan tidak mencampur USD dan IDR", async () => {
    seed({
      bank_cash_facility: [facility("f1"), facility("usd", { currency_code: "USD" })],
      bank_cash_event: [drawn("f1"), drawn("usd")],
      bank_cash_fee_month: [month("f1", "2026-05-31"), month("usd", "2026-05-31")],
    });
    expect((await run("RPT-09", {})).result.rows).toEqual([]);
    expect((await run("RPT-16", {})).result.rows).toEqual([]);
  });

  it("laporan tanpa fasilitas atau tanpa bulan tertutup tidak galat", async () => {
    seed({});
    expect((await run("RPT-09", { ccy: "IDR" })).result.rows).toEqual([]);
    expect((await run("RPT-16", { ccy: "IDR" })).result.rows).toEqual([]);
  });

  it("RPT-09 tidak lagi menjadi laporan jadwal angsuran bank lama", () => {
    expect(REPORTS.find((r) => r.id === "RPT-09")!.name).toBe("Summary Bank Loan Tunai");
  });
});

describe("AC-4 layar bank lama dihapus", () => {
  it("/bank-loans membuka daftar bank cash", () => {
    expect(() => BankLoansIndex()).toThrow("REDIRECT /bank-loans/cash");
  });

  it("tidak ada kode aplikasi yang membaca atau menulis tabel bank_loan lama", () => {
    const hits: string[] = [];
    const oldTables = /["'](bank_loan|bank_repayment_schedule)["']/;
    const scan = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) {
          if (name !== "__tests__" && name !== "testing") scan(path);
        } else if (/\.tsx?$/.test(name) && !path.includes("audit-log") && oldTables.test(readFileSync(path, "utf8"))) {
          hits.push(path);
        }
      }
    };
    scan("src");
    expect(hits).toEqual([]);
  });

  it("bank yang masih dirujuk fasilitas bank cash tidak bisa dihapus", async () => {
    seed({ bank: [{ id: "b1", name: "Bank A", is_deleted: false, is_active: true }], bank_cash_facility: [facility("f1")] });
    await expect(deleteMaster(masterForm("b1"))).rejects.toThrow(/REDIRECT .*err=.*dirujuk/);
    expect(holder.db!.tables.bank[0]).toMatchObject({ is_deleted: false });
  });

  it("bank tidak dihapus bila pemeriksaan rujukan gagal", async () => {
    seed({ bank: [{ id: "b1", name: "Bank A", is_deleted: false, is_active: true }], bank_cash_facility: [facility("f1")] });
    holder.db!.failNext("bank_cash_facility", "select", "koneksi putus");
    await expect(deleteMaster(masterForm("b1"))).rejects.toThrow(/REDIRECT .*err=.*koneksi/);
    expect(holder.db!.tables.bank[0]).toMatchObject({ is_deleted: false });
  });

  it("bank tanpa rujukan tetap bisa dihapus", async () => {
    seed({ bank: [{ id: "b1", name: "Bank A", is_deleted: false, is_active: true }], bank_cash_facility: [] });
    await expect(deleteMaster(masterForm("b1"))).rejects.toThrow(/REDIRECT .*ok=/);
    expect(holder.db!.tables.bank[0]).toMatchObject({ is_deleted: true });
  });
});
