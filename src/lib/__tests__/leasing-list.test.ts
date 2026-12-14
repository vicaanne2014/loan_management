import ExcelJS from "exceljs";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeDb } from "@/lib/testing/fake-supabase";
import { holder } from "@/lib/testing/mocks";
import { menuFor, ROLES } from "@/lib/rbac";
import { GET as exportGet } from "@/app/api/export/[...slug]/route";
import LeasingPage from "@/app/(app)/leasing/page";

const who = vi.hoisted(() => ({ role: "TREASURY_ADMIN" as string | null }));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/rbac", async (original) => {
  const real = await original<typeof import("@/lib/rbac")>();
  return { ...real, can: (role: Parameters<typeof real.can>[0], perm: Parameters<typeof real.can>[1]) => (role as string) !== "TANPA_AKSES" && real.can(role, perm) };
});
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

const inst = (due_date: string, principal: string, paid_date: string | null = null) => ({ due_date, principal, interest: "1000000.0000", paid_date });
const contract = (id: string, over: Record<string, unknown> = {}) => ({
  id, contract_number: `LS-${id}`, asset_description: `Dump truck ${id}`, fixed_asset_number: `FA-${id}`, currency_code: "IDR",
  financed_amount: "900000000.0000", tenor_months: 36, interest_rate: "0.09000000", start_date: "2025-01-01", status: "ACTIVE", is_deleted: false,
  lessor: { name: "Lessor Alfa" },
  leasing_installment: [inst("2027-12-01", "300000000.0000"), inst("2026-03-01", "300000000.0000", "2026-03-01"), inst("2026-07-01", "300000000.0000")],
  ...over,
});

beforeEach(() => {
  who.role = "TREASURY_ADMIN";
  holder.db = createFakeDb({
    leasing_contract: [
      contract("1"),
      contract("2", { currency_code: "USD", financed_amount: "50000.0000", status: "DRAFT", leasing_installment: [inst("2026-02-01", "50000.0000")] }),
      contract("3", { lessor: { name: "Lessor Beta" }, financed_amount: "100000000.0000", leasing_installment: [inst("2026-05-01", "50000000.0000"), inst("2026-08-01", "50000000.0000")] }),
      contract("4", { lessor: { name: "Lessor Beta" }, status: "PAID_OFF", financed_amount: "10000000.0000", leasing_installment: [inst("2025-12-01", "10000000.0000", "2025-12-01")] }),
      contract("5", { is_deleted: true }),
      contract("6", { lessor: { name: "Lessor Gamma" }, status: "CANCELLED", leasing_installment: [] }),
    ],
  });
});

const render = async (sp: Record<string, string | string[]> = {}) => renderToStaticMarkup(await LeasingPage({ searchParams: Promise.resolve(sp) }));
const text = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
const rows = (html: string) => [...html.matchAll(/<tr[^]*?<\/tr>/g)].map((m) => m[0]);
const rowWith = (html: string, needle: string) => rows(html).find((r) => r.includes(needle))!;
const cells = (row: string) => [...row.matchAll(/<t[hd]\b[^>]*>([^]*?)<\/t[hd]>/g)].map((m) => text(m[1]));
const width = (row: string) => [...row.matchAll(/<t[hd]\b([^>]*)>/g)].reduce((a, m) => a + Number(/colspan="(\d+)"/i.exec(m[1])?.[1] ?? 1), 0);
const foot = (html: string) => rows(html.slice(html.indexOf("<tfoot"))).map(cells);
const found = async (sp: Record<string, string>) => [...new Set((await render(sp)).match(/\/leasing\/\d/g) ?? [])].map((x) => x.at(-1)).sort();

describe("AC-1 nama menu dan kolom", () => {
  it.each(ROLES)("%s: sub menu Leasing bernama Fasilitas", (role) => {
    expect(menuFor(role).find((g) => g.key === "leasing")!.items!.map((i) => i.label)).toEqual(["Fasilitas", "Master Agreement"]);
  });

  it("tujuh kolom, tiap baris selebar tujuh, dikelompokkan per lembaga", async () => {
    const html = await render();
    expect(html).toContain("Fasilitas Leasing");
    expect(cells(rows(html)[0])).toEqual(["No. Kontrak", "Aset", "Pembiayaan", "Sisa Pokok", "Cicilan Terdekat", "Jatuh Tempo", "Status"]);
    for (const row of rows(html)) expect(width(row)).toBe(7);
    expect(html.match(/aria-expanded/g)).toHaveLength(3);
    expect(await found({})).toEqual(["1", "2", "3", "4", "6"]);
  });

  it("angka per kontrak sama dengan detail", async () => {
    expect(cells(rowWith(await render(), 'href="/leasing/1"'))).toEqual(["LS-1", "Dump truck 1", "IDR 900.000.000,00", "600.000.000,00", "01 Jul 2026 301.000.000,00", "01 Des 2027", "Aktif"]);
    expect(cells(rowWith(await render(), 'href="/leasing/6"')).slice(4, 6)).toEqual(["—", "—"]);
  });
});

describe("AC-2 ringkasan lembaga dan peringatan", () => {
  it("jatuh tempo terdekat dari yang aktif, jumlah per status, total per mata uang", async () => {
    const html = await render();
    const alfa = cells(rowWith(html, "Lessor Alfa"));
    expect(alfa[0]).toContain("2 kontrak");
    expect([alfa[2], alfa[3], alfa[5], alfa[6]]).toEqual(["USD 50.000,00 IDR 900.000.000,00", "USD 50.000,00 IDR 600.000.000,00", "01 Des 2027", "1 Aktif · 1 Draft"]);
    expect(cells(rowWith(html, "Lessor Beta")).slice(5)).toEqual(["01 Agu 2026", "1 Aktif · 1 Lunas"]);
    expect(cells(rowWith(html, "Lessor Gamma"))[5]).toBe("—");
  });

  it("total keseluruhan dipisah per mata uang", async () => {
    expect(foot(await render())).toEqual([
      ["TOTAL USD", "USD 50.000,00", "50.000,00", ""],
      ["TOTAL IDR", "IDR 1.910.000.000,00", "1.600.000.000,00", ""],
    ]);
  });

  it("cicilan terlambat dan hampir selesai diberi tanda", async () => {
    const row = cells(rowWith(await render(), 'href="/leasing/3"'));
    expect(row[4]).toContain("Terlambat");
    expect(row[6]).toBe("Aktif Jatuh tempo 52 hari");
  });
});

describe("kontrak yang cicilannya sudah lunas semua", () => {
  it.each(["2026-01-01", "2026-07-01"])("tidak diberi tanda Kadaluarsa atau Jatuh tempo (cicilan terakhir %s)", async (due) => {
    holder.db = createFakeDb({ leasing_contract: [contract("7", { leasing_installment: [inst(due, "900000000.0000", "2025-12-01")] })] });
    const row = cells(rowWith(await render(), 'href="/leasing/7"'));
    expect([row[3], row[6]]).toEqual(["0,00", "Aktif"]);
  });
});

describe("AC-3 filter", () => {
  it("cari, status, dan mata uang", async () => {
    expect(await found({ q: "beta" })).toEqual(["3", "4"]);
    expect(await found({ q: "LS-1" })).toEqual(["1"]);
    expect(await found({ status: "PAID_OFF" })).toEqual(["4"]);
    expect(await found({ ccy: "USD" })).toEqual(["2"]);
    expect(foot(await render({ ccy: "USD" }))).toEqual([["TOTAL USD", "USD 50.000,00", "50.000,00", ""]]);
    const html = await render({ q: "LS-1" });
    expect(html).toContain('aria-expanded="true"');
    expect(html).not.toContain('aria-expanded="false"');
    expect(await render({ q: "tidak-ada" })).toContain("Belum ada kontrak leasing");
    expect((await render()).match(/<select/g)).toHaveLength(2);
    expect(await found({ q: ["beta", "alfa"] } as unknown as Record<string, string>)).toEqual(["3", "4"]);
  });
});

describe("AC-4 Excel", () => {
  const download = async (query = "") => {
    const res = await exportGet(new Request(`http://x/api/export/leasing?${query}`), { params: Promise.resolve({ slug: ["leasing"] }) } as never);
    if (res.status !== 200) return { status: res.status, values: [] as unknown[][] };
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await res.arrayBuffer());
    const ws = wb.worksheets[0];
    const values: unknown[][] = [];
    for (let r = 6; r <= ws.rowCount; r++) values.push((ws.getRow(r).values as unknown[]).slice(1));
    return { status: res.status, values };
  };

  it("baris sama dengan layar dan total per mata uang", async () => {
    const { values } = await download();
    expect(values[0]).toEqual(["Lembaga", "No. Kontrak", "Aset", "FA SAP", "Mata Uang", "Pembiayaan", "Sisa Pokok", "Cicilan Terdekat", "Nilai Cicilan", "Jatuh Tempo", "Tenor (bln)", "Rate", "Mulai", "Status"]);
    expect(values.slice(1, 6).map((r) => r[1])).toEqual(["LS-1", "LS-2", "LS-3", "LS-4", "LS-6"]);
    expect([values[1][5], values[1][6], values[1][8], values[1][11]]).toEqual([900000000, 600000000, 301000000, 0.09]);
    expect(values.slice(6).map((r) => r[0])).toEqual(["TOTAL USD", "TOTAL IDR"]);
    expect(values[6][5]).toMatchObject({ formula: 'SUMIF(E7:E11,"USD",F7:F11)' });
    expect((await download("ccy=USD")).values.map((r) => r[1])).toEqual(["No. Kontrak", "LS-2", undefined]);
  });

  it("tanpa login ditolak, role tanpa facility.read ditolak", async () => {
    who.role = null;
    expect((await download()).status).toBe(401);
    who.role = "TANPA_AKSES";
    expect((await download()).status).toBe(403);
  });
});

describe("AC-5 judul menempel dan tombol", () => {
  it("judul, Excel, dan PDF", async () => {
    const html = await render({ ccy: "IDR" });
    const heads = [...html.slice(html.indexOf("<thead"), html.indexOf("</thead>")).matchAll(/<th\b[^>]*>/g)].map((m) => m[0]);
    expect(heads).toHaveLength(7);
    for (const head of heads) expect(head).toContain("xl:sticky xl:top-16 xl:z-10");
    expect(html).toContain("/api/export/leasing?ccy=IDR");
    expect(html).toContain("PDF");
    expect(html).toContain("tbl-tight");
  });
});
