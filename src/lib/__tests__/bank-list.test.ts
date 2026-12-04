import ExcelJS from "exceljs";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeDb } from "@/lib/testing/fake-supabase";
import { holder } from "@/lib/testing/mocks";
import { GET as exportGet } from "@/app/api/export/[...slug]/route";
import CashPage from "@/app/(app)/bank-loans/cash/page";
import NonCashPage from "@/app/(app)/bank-loans/noncash-agreements/page";

const who = vi.hoisted(() => ({ role: "TREASURY_ADMIN" as string | null }));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", async () => (await import("@/lib/testing/mocks")).supabaseMock);
vi.mock("@/lib/today", () => ({ today: () => "2026-06-10" }));
vi.mock("@/lib/session", () => {
  const session = () => ({ user: { id: "u1", full_name: "Penguji" }, role: who.role, roleLabel: "Penguji" });
  return { requirePermission: async () => session(), pageGuard: async () => session(), getSession: async () => session(), hasPerm: () => true };
});
vi.mock("next/navigation", async () => ({
  ...(await import("@/lib/testing/mocks")).navigationMock,
  useRouter: () => ({}), usePathname: () => "/", useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const cash = (id: string, over: Record<string, unknown> = {}) => ({
  id, bank_id: "b1", agreement_number: `PK-${id}`, currency_code: "IDR", facility_type: "REVOLVING", plafond_amount: "1000000000.0000",
  start_date: "2026-01-01", end_date: "2028-12-31", margin_1m: "0.01500000", margin_3m: null, margin_6m: null, fee_basis: "UNDRAWN",
  fee_tiers: { UNDRAWN: [{ minRatio: "0", rate: "0.001" }] }, fee_payment_days: ["05-25"], status: "ACTIVE", is_deleted: false,
  bank: { name: "Bank Alfa" }, ...over,
});
const noncash = (id: string, over: Record<string, unknown> = {}) => ({
  id, bank_id: "b1", agreement_number: `NC-${id}`, facility_type: "BANK_GARANSI", currency_code: "IDR", plafond_amount: "700000000",
  start_date: "2026-01-01", end_date: "2027-12-31", borrowing_approval_ok: true, boc_approval_ok: true, status: "ACTIVE", is_deleted: false,
  bank: { name: "Bank Alfa" }, ...over,
});

const seed = () => (holder.db = createFakeDb({
  bank_cash_facility: [
    cash("1"),
    cash("2", { currency_code: "USD", plafond_amount: "5000000.0000", facility_type: "TERM_LOAN", status: "DRAFT", end_date: "2026-01-31" }),
    cash("3", { bank: { name: "Bank Beta" }, end_date: "2026-07-01", plafond_amount: "200000000.0000" }),
    cash("4", { is_deleted: true }),
  ],
  bank_cash_event: [{ id: "e1", facility_id: "1", seq: 1, event_type: "DRAWDOWN", event_date: "2026-05-08", drawdown_id: null, amount: "400000000.0000", tenor: "1M", benchmark_rate: "0.02000000", period_start: null, reverses_event_id: null }],
  bank_cash_amendment: [{ id: "a1", facility_id: "1", amendment_no: 1, effective_from: "2026-02-01", amendment_types: ["PLAFOND"], new_plafond: "1500000000.0000", new_end_date: null, new_margin_1m: null, new_margin_3m: null, new_margin_6m: null, borrowing_approval_ok: true, boc_approval_ok: true, notes: null }],
  bank_noncash_agreement: [
    noncash("1"),
    noncash("2", { currency_code: "USD", plafond_amount: "300000", facility_type: "SKBDN_LC", status: "DRAFT", end_date: "2026-02-01" }),
    noncash("3", { bank: { name: "Bank Beta" }, end_date: "2026-06-30", plafond_amount: "50000000" }),
    noncash("4", { bank: { name: "Bank Beta" }, end_date: "2026-05-01", plafond_amount: "90000000" }),
  ],
}));

beforeEach(() => {
  who.role = "TREASURY_ADMIN";
  seed();
});

type Page = (p: { searchParams: Promise<Record<string, string>> }) => Promise<React.ReactElement>;
const render = async (page: unknown, sp: Record<string, string> = {}) => renderToStaticMarkup(await (page as Page)({ searchParams: Promise.resolve(sp) }));
const text = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
const rows = (html: string) => [...html.matchAll(/<tr[^]*?<\/tr>/g)].map((m) => m[0]);
const rowWith = (html: string, needle: string) => rows(html).find((r) => r.includes(needle))!;
const cells = (row: string) => [...row.matchAll(/<t[hd]\b[^>]*>([^]*?)<\/t[hd]>/g)].map((m) => text(m[1]).replace(/ +/g, " "));
const width = (row: string) => [...row.matchAll(/<t[hd]\b([^>]*)>/g)].reduce((a, m) => a + Number(/colspan="(\d+)"/i.exec(m[1])?.[1] ?? 1), 0);
const foot = (html: string) => rows(html.slice(html.indexOf("<tfoot"))).map(cells);

describe("AC-1 daftar Bank Loan Cash", () => {
  it("tujuh kolom, tiap baris selebar tujuh, dikelompokkan per bank", async () => {
    const html = await render(CashPage);
    expect(cells(rowWith(html, "No. Perjanjian"))).toEqual(["No. Perjanjian", "Jenis", "Plafon", "Outstanding", "Undrawn", "Jatuh Tempo", "Status"]);
    expect(new Set(rows(html).map(width))).toEqual(new Set([7]));
    expect(html.match(/aria-expanded="false"/g)).toHaveLength(2);
    expect(html).not.toContain("PK-4");
  });

  it("nilai agreement sama dengan ringkasan fasilitas dan amandemen ada di bawahnya", async () => {
    const html = await render(CashPage);
    expect(cells(rowWith(html, 'href="/bank-loans/cash/1"'))).toEqual(["PK-1", "Revolving", "IDR 1.500.000.000,00", "400.000.000,00", "1.100.000.000,00", "31 Des 2028", "Aktif"]);
    const after = html.slice(html.indexOf('href="/bank-loans/cash/1"'));
    expect(text(rowWith(after, "Amandemen 1"))).toMatch(/Plafon 1\.000\.000\.000,00 → 1\.500\.000\.000,00.*01 Feb 2026/);
  });
});

describe("AC-2 daftar Fasilitas Non-Cash", () => {
  it("lima kolom dan tiap baris selebar lima", async () => {
    const html = await render(NonCashPage);
    expect(cells(rowWith(html, "No. Perjanjian"))).toEqual(["No. Perjanjian", "Jenis", "Plafon", "Jatuh Tempo", "Status"]);
    expect(new Set(rows(html).map(width))).toEqual(new Set([5]));
    expect(cells(rowWith(html, 'href="/bank-loans/noncash-agreements/1"'))).toEqual(["NC-1", "Bank Garansi", "IDR 700.000.000,00", "31 Des 2027", "Aktif"]);
  });

  it("total hanya fasilitas aktif yang belum berakhir", async () => {
    const html = await render(NonCashPage);
    expect(foot(html)).toEqual([["Total plafon aktif IDR (2 fasilitas)", "IDR 750.000.000,00", ""]]);
    expect(cells(rowWith(html, "Bank Beta"))[2]).toBe("IDR 50.000.000,00");
  });
});

describe("AC-3 ringkasan bank dan peringatan", () => {
  it("jenis, jatuh tempo terdekat dari yang aktif, jumlah per status, total per mata uang", async () => {
    const row = cells(rowWith(await render(CashPage), "Bank Alfa"));
    expect(row[0]).toContain("2 fasilitas");
    expect([row[1], row[5], row[6]]).toEqual(["Revolving, Term Loan", "31 Des 2028", "1 Aktif · 1 Draft"]);
    expect(row[2]).toBe("USD 5.000.000,00 IDR 1.500.000.000,00");
  });

  it("total keseluruhan dipisah per mata uang", async () => {
    expect(foot(await render(CashPage))).toEqual([
      ["TOTAL USD", "USD 5.000.000,00", "0,00", "5.000.000,00", ""],
      ["TOTAL IDR", "IDR 1.700.000.000,00", "400.000.000,00", "1.300.000.000,00", ""],
    ]);
  });

  it("peringatan hampir dan lewat jatuh tempo", async () => {
    expect(cells(rowWith(await render(CashPage), 'href="/bank-loans/cash/3"'))[6]).toBe("Aktif Jatuh tempo 21 hari");
    const html = await render(NonCashPage);
    expect(cells(rowWith(html, 'href="/bank-loans/noncash-agreements/4"'))[4]).toBe("Aktif Kadaluarsa");
    expect(cells(rowWith(html, 'href="/bank-loans/noncash-agreements/2"'))[4]).toBe("Draft");
  });
});

describe("AC-4 filter", () => {
  it.each([[CashPage, "cash", "PK"], [NonCashPage, "noncash-agreements", "NC"]])("cari, status, dan mata uang (%#)", async (page, path, prefix) => {
    const found = async (sp: Record<string, string>) => [...new Set((await render(page, sp)).match(new RegExp(`${path}/\\d`, "g")) ?? [])].map((x) => `${prefix}-${x.at(-1)}`).sort();
    expect(await found({ q: "beta" })).toContain(`${prefix}-3`);
    expect(await found({ q: "beta" })).not.toContain(`${prefix}-1`);
    expect(await found({ status: "DRAFT" })).toEqual([`${prefix}-2`]);
    expect(await found({ ccy: "USD" })).toEqual([`${prefix}-2`]);
    expect(await found({ status: "all" })).toContain(`${prefix}-1`);
    const html = await render(page, { q: `${prefix}-1` });
    expect(html).toContain('aria-expanded="true"');
    expect(html).not.toContain('aria-expanded="false"');
    expect(await render(page, { q: "tidak-ada" })).toContain("Belum ada fasilitas");
    expect((await render(page)).match(/<select/g)).toHaveLength(2);
  });

  it.each([CashPage, NonCashPage])("parameter berulang memakai nilai pertama (%#)", async (page) => {
    const html = await render(page, { q: ["beta", "alfa"] } as unknown as Record<string, string>);
    expect(html).toContain("Bank Beta");
    expect(html).not.toContain("Bank Alfa");
  });

  it("total mengikuti filter", async () => {
    expect(foot(await render(CashPage, { ccy: "USD" }))).toEqual([["TOTAL USD", "USD 5.000.000,00", "0,00", "5.000.000,00", ""]]);
  });
});

describe("AC-5 Excel", () => {
  const download = async (kind: string, query = "") => {
    const res = await exportGet(new Request(`http://x/api/export/${kind}?${query}`), { params: Promise.resolve({ slug: [kind] }) } as never);
    if (res.status !== 200) return { status: res.status, values: [] as unknown[][] };
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await res.arrayBuffer());
    const ws = wb.worksheets[0];
    const values: unknown[][] = [];
    for (let r = 6; r <= ws.rowCount; r++) values.push((ws.getRow(r).values as unknown[]).slice(1));
    return { status: res.status, values };
  };
  const firstTwo = (v: unknown[][]) => v.slice(1).map((r) => [r[0], r[1]]);

  it("cash: baris sama dengan layar dan total per mata uang", async () => {
    const { values } = await download("bank-cash");
    expect(values[0]).toEqual(["Bank", "No. Perjanjian", "Jenis", "Mata Uang", "Plafon", "Outstanding", "Undrawn", "Utilisasi", "Margin", "Mulai", "Akhir", "Status", "Amandemen"]);
    expect(values[1][12]).toBe("1. Plafon 1.000.000.000,00 → 1.500.000.000,00 (01 Feb 2026)");
    expect(values[2][12] ?? "").toBe("");
    expect(firstTwo(values).slice(0, 3)).toEqual([["Bank Alfa", "PK-1"], ["Bank Alfa", "PK-2"], ["Bank Beta", "PK-3"]]);
    expect(values.slice(4).map((r) => r[0])).toEqual(["TOTAL USD", "TOTAL IDR"]);
    expect(values[4][4]).toMatchObject({ formula: 'SUMIF(D7:D9,"USD",E7:E9)' });
    expect((await download("bank-cash", "ccy=USD")).values.map((r) => r[1])).toEqual(["No. Perjanjian", "PK-2", undefined]);
  });

  it("non-cash: total hanya dari plafon aktif", async () => {
    const { values } = await download("bank-noncash");
    expect(values[0]).toEqual(["Bank", "No. Perjanjian", "Jenis", "Mata Uang", "Plafon", "Plafon Aktif", "Mulai", "Akhir", "Sisa Hari", "Status"]);
    const body = values.slice(1, 5);
    expect(body.map((r) => r[1])).toEqual(["NC-1", "NC-2", "NC-3", "NC-4"]);
    expect(body.map((r) => r[5] ?? null)).toEqual([700000000, null, 50000000, null]);
    const total = values.at(-1)!;
    expect(total[4]).toBeUndefined();
    expect(total[5]).toMatchObject({ formula: expect.stringContaining("SUMIF") });
  });

  it.each(["bank-cash", "bank-noncash"])("%s: tanpa login ditolak", async (kind) => {
    who.role = null;
    expect((await download(kind)).status).toBe(401);
  });
});

describe("AC-6 judul menempel dan tombol", () => {
  it.each([[CashPage, "bank-cash", 7], [NonCashPage, "bank-noncash", 5]])("judul, Excel, dan PDF (%#)", async (page, kind, count) => {
    const html = await render(page, { ccy: "IDR" });
    const heads = [...html.slice(html.indexOf("<thead"), html.indexOf("</thead>")).matchAll(/<th\b[^>]*>/g)].map((m) => m[0]);
    expect(heads).toHaveLength(count as number);
    for (const head of heads) expect(head).toContain("xl:sticky xl:top-[88px] xl:z-10");
    expect(html).toContain(`/api/export/${kind}?ccy=IDR`);
    expect(html).toContain("PDF");
    expect(html).toContain("tbl-tight");
  });
});
