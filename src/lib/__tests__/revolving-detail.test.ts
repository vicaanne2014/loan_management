import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeDb } from "@/lib/testing/fake-supabase";
import { holder } from "@/lib/testing/mocks";
import FacilityDetail from "@/app/(app)/intercompany/facilities/[id]/page";

const data = vi.hoisted(() => ({
  facility: {} as Record<string, unknown>, tranches: [] as Record<string, unknown>[], txns: [] as Record<string, unknown>[],
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", async () => (await import("@/lib/testing/mocks")).supabaseMock);
vi.mock("@/lib/session", async () => {
  const { sessionMock } = await import("@/lib/testing/mocks");
  return { ...sessionMock, pageGuard: sessionMock.requirePermission, hasPerm: () => true };
});
vi.mock("@/lib/today", () => ({ today: () => "2026-06-01" }));
vi.mock("@/components/audit-timeline", () => ({ AuditTimeline: () => null }));
vi.mock("@/lib/data/txn", () => ({
  getFacility: async () => data.facility, listTranches: async () => data.tranches, listTransactions: async () => data.txns,
}));
vi.mock("next/navigation", async () => ({
  ...(await import("@/lib/testing/mocks")).navigationMock,
  useRouter: () => ({}), usePathname: () => "/", useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const tranche = (id: string, no: number, day: string, outstanding: string) => ({
  id, tranche_no: no, disbursement_date: day, outstanding_principal: outstanding, status: outstanding === "0.0000" ? "CLOSED" : "OPEN", last_period_end: null,
});

const txn = (line: number, tranche_id: string | null, over: Record<string, unknown> = {}) => ({
  id: `x${line}`, line_no: line, tranche_id, txn_type: "DRAWDOWN", status: "POSTED", source_flag: "MANUAL", currency_code: "USD",
  notice_date: null, disbursement_date: "2020-06-08", due_date: "2020-09-08", days: 92, rate_based_date: "2020-06-04", rate_tenor: "3M",
  drawdown_amount: "0.0000", settlement_principal: "0.0000", interest_base_amount: "12500000.0000", interest_base_mode: "DRAWDOWN_NET",
  interest_base_formula: "Penarikan 16,000,000 − pelunasan (3,500,000)", benchmark_rate: "0.00317630", margin_rate: "0.01500000",
  effective_rate: "0.01817630", interest_amount: "58063.1806", wht_amount: "-8709.4771", total_settlement: "49353.7035",
  manual_reason: null, calc_trace: null, ...over,
});

beforeEach(() => {
  holder.db = createFakeDb({ facility_amendment: [], facility_approval: [], app_user: [], attachment: [], approval_log: [] });
  data.facility = {
    id: "f1", agreement_number: "234004", party_name: "PT Uji", facility_type: "REVOLVING", currency_code: "USD", status: "ACTIVE",
    plafond_amount: "100000000.0000", outstanding_amount: "13000000.0000", undrawn_amount: "87000000.0000", open_tranches: 2,
  };
  data.tranches = [tranche("a", 1, "2020-06-08", "12500000.0000"), tranche("b", 2, "2020-09-08", "500000.0000"), tranche("c", 3, "2020-09-08", "0.0000")];
  data.txns = [
    txn(1, "a", { drawdown_amount: "16000000.0000" }),
    txn(2, "a", { txn_type: "SETTLEMENT", settlement_principal: "1000000.0000", interest_base_amount: "1000000.0000", interest_base_mode: "SETTLEMENT_AMOUNT", days: 45, interest_amount: "2272.0375", wht_amount: "-340.8056", total_settlement: "1001931.2319" }),
    txn(3, "b", { drawdown_amount: "500000.0000", interest_amount: "0.0000", wht_amount: "0.0000", total_settlement: "0.0000" }),
    txn(4, "c", { drawdown_amount: "700000.0000", interest_base_mode: "MANUAL_OVERRIDE", manual_reason: "Sesuai surat", interest_amount: "999.0000" }),
    txn(5, null, { effective_rate: null, benchmark_rate: null, margin_rate: null }),
  ];
});

const render = async (sp: Record<string, string> = {}) =>
  renderToStaticMarkup(await FacilityDetail({ params: Promise.resolve({ id: "f1" }), searchParams: Promise.resolve(sp) }));
const text = (html: string) => html.replace(/<dialog[^]*?<\/dialog>/g, "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
const body = (html: string) => /<tbody>[^]*?<\/tbody>/.exec(html)![0];
const rows = (html: string) => [...body(html).replace(/<dialog[^]*?<\/dialog>/g, "").matchAll(/<tr[^]*?<\/tr>/g)].map((m) => m[0]);
const lines = (html: string) => rows(html).map((r) => Number(text(r).split(" ")[0]));
const foot = (html: string) => text(/<tfoot>[^]*?<\/tfoot>/.exec(html)![0]);
const chips = (html: string) => [...(/<nav aria-label="Filter penarikan"[^]*?<\/nav>/.exec(html)?.[0] ?? "").matchAll(/<a\b([^>]*)>([^]*?)<\/a>/g)]
  .map((m) => ({ attrs: m[1].replace(/&amp;/g, "&"), label: text(m[2]) }));
const dialog = (html: string, line: number) => text((new RegExp(`<dialog[^>]*aria-label="Rumus bunga baris ${line}"[^]*?</dialog>`).exec(html)?.[0] ?? "").replace(/<\/?dialog[^>]*>/g, ""));

describe("AC-1 tiap baris menyebut penarikannya", () => {
  it("pelunasan menyebut penarikan asal; dua penarikan sehari dibedakan; baris tanpa penarikan tetap tampil", async () => {
    const html = await render();
    const r = rows(html).map(text);
    expect(r[0]).toContain("Penarikan 08 Jun 2020");
    expect(r[1]).toContain("Penarikan 08 Jun 2020");
    expect(r[2]).toContain("Penarikan 08 Sep 2020 (1)");
    expect(r[3]).toContain("Penarikan 08 Sep 2020 (2)");
    expect(r[4]).not.toContain("Penarikan 0");
    expect(lines(html)).toEqual([1, 2, 3, 4, 5]);
  });
});

describe("AC-2 filter penarikan", () => {
  it("daftar penarikan dengan outstanding dan status", async () => {
    const list = chips(await render());
    expect(list.map((c) => c.label)).toEqual([
      "Semua penarikan",
      "Penarikan 08 Jun 2020 12.500.000,00 · Terbuka",
      "Penarikan 08 Sep 2020 (1) 500.000,00 · Terbuka",
      "Penarikan 08 Sep 2020 (2) 0,00 · Lunas",
    ]);
    expect(list[0].attrs).toContain('aria-current="true"');
  });

  it("satu atau beberapa penarikan; tabel dan total mengikuti; pilihan kedua tidak membuang yang pertama", async () => {
    const one = await render({ dd: "a" });
    expect(lines(one)).toEqual([1, 2]);
    expect(foot(one)).toContain("16.000.000,00 1.000.000,00 60.335,22");
    const href = (html: string, label: string) => chips(html).find((c) => c.label.startsWith(label))!.attrs;
    expect(href(one, "Penarikan 08 Sep 2020 (1)")).toContain("dd=a%2Cb");
    expect(href(one, "Penarikan 08 Jun 2020")).not.toContain("dd=");
    expect(href(one, "Penarikan 08 Jun 2020")).toContain('aria-current="true"');
    expect(lines(await render({ dd: "a,b" }))).toEqual([1, 2, 3]);
  });

  it("digabung dengan filter lain dan pilihan tidak hilang", async () => {
    const html = await render({ dd: "a", type: "SETTLEMENT" });
    expect(lines(html)).toEqual([2]);
    expect(chips(html)[0].attrs).toContain("type=SETTLEMENT");
    expect(chips(html)[0].attrs).not.toContain("dd=");
    const form = /<form[^>]*>(?:(?!<\/form>)[^])*name="from"[^]*?<\/form>/.exec(html)![0];
    expect(form).toMatch(/name="dd" value="a"/);
    expect(form).toMatch(/name="type" value="SETTLEMENT"/);
  });

  it("id yang tidak dikenal diabaikan", async () => {
    expect(lines(await render({ dd: "zzz" }))).toEqual([1, 2, 3, 4, 5]);
    expect(lines(await render({ dd: "zzz,b" }))).toEqual([3]);
  });
});

describe("AC-3 rumus bunga", () => {
  it("angka tersimpan: basis, benchmark + margin, hari/360, bunga, pajak, total", async () => {
    const d = dialog(await render(), 1);
    for (const part of ["12.500.000,00", "0,31763%", "1,5%", "1,81763%", "92 ÷ 360", "58.063,18", "-8.709,48", "49.353,70", "Penarikan − pelunasan tengah periode", "Penarikan 08 Jun 2020"]) expect(d).toContain(part);
    expect(d).not.toContain("berbeda");
    expect(dialog(await render(), 2)).toContain("1.000.000,00");
  });

  it("tombol bisa dicapai keyboard; baris tanpa bunga tidak menawarkan rumus", async () => {
    const html = await render();
    expect(html).toMatch(/<button type="button"[^>]*aria-label="Lihat rumus bunga baris 1"/);
    expect(html).not.toContain("Lihat rumus bunga baris 3");
  });

  it("basis manual dinyatakan dan selisih dengan rumus diberi catatan", async () => {
    const d = dialog(await render(), 4);
    expect(d).toContain("Basis diisi manual: Sesuai surat");
    expect(d).toContain("berbeda dari hasil rumus");
  });

  it("baris tanpa suku bunga tersimpan tetap menjelaskan", async () => {
    const d = dialog(await render(), 5);
    expect(d).toContain("Suku bunga tidak tersimpan");
    expect(d).toContain("58.063,18");
    expect(d).not.toContain("berbeda");
  });
});

describe("AC-4 term loan tidak berubah", () => {
  it("tanpa filter penarikan, tanpa nama penarikan, tanpa tombol rumus", async () => {
    data.facility.facility_type = "TERM_LOAN";
    const html = await render({ dd: "a" });
    expect(chips(html)).toEqual([]);
    expect(lines(html)).toEqual([1, 2, 3, 4, 5]);
    expect(text(body(html))).not.toContain("Penarikan 08");
    expect(html).not.toContain("Lihat rumus bunga");
  });
});

describe("temuan review iterasi 1", () => {
  const only = async (over: Record<string, unknown>) => {
    data.txns = [txn(1, "a", over)];
    return dialog(await render(), 1);
  };

  it("baris pembalik: tanda sesuai angka tersimpan, tanpa peringatan palsu", async () => {
    const d = await only({ txn_type: "REVERSAL", interest_amount: "-58063.1806", wht_amount: "8709.4771", total_settlement: "-49353.7035" });
    expect(d).toContain("Bunga pembalik = −(basis × suku bunga × hari ÷ 360)");
    expect(d).toContain("-58.063,18");
    expect(d).not.toContain("berbeda");
  });

  it("suku bunga tampil sepresisi yang tersimpan", async () => {
    const d = await only({ benchmark_rate: "0.05333521", margin_rate: "0.01500000", effective_rate: "0.06833521", interest_amount: "218293.0319", wht_amount: "-32743.9548", total_settlement: "185549.0771" });
    expect(d).toContain("5,333521% + 1,5% = 6,833521%");
  });

  it("uraian basis memakai format angka Indonesia", async () => {
    const d = await only({ interest_base_formula: "Outstanding awal periode 16,000,000 − baris Excel 12 (1,000,000.5)" });
    expect(d).toContain("Outstanding awal periode 16.000.000,00 − baris Excel 12 (1.000.000,50)");
  });

  it("total yang tidak sama dengan pokok + bunga + WHT diberi catatan", async () => {
    expect(await only({ total_settlement: "50000.0000" })).toContain("Total tersimpan berbeda");
    expect(await only({})).not.toContain("berbeda");
  });
});
