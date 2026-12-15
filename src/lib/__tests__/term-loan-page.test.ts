import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeDb } from "@/lib/testing/fake-supabase";
import { holder } from "@/lib/testing/mocks";
import FacilityDetail from "@/app/(app)/intercompany/facilities/[id]/page";

const data = vi.hoisted(() => ({
  facility: {} as Record<string, unknown>, tranches: [] as Record<string, unknown>[], txns: [] as Record<string, unknown>[],
  noRate: false, asked: [] as [string, string, number][],
}));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", async () => (await import("@/lib/testing/mocks")).supabaseMock);
vi.mock("@/lib/session", async () => {
  const { sessionMock } = await import("@/lib/testing/mocks");
  return { ...sessionMock, pageGuard: sessionMock.requirePermission, hasPerm: () => true };
});
vi.mock("@/lib/today", () => ({ today: () => "2026-12-08" }));
vi.mock("@/components/audit-timeline", () => ({ AuditTimeline: () => null }));
vi.mock("@/lib/data/txn", () => ({
  getFacility: async () => data.facility, listTranches: async () => data.tranches, listTransactions: async () => data.txns,
}));
vi.mock("@/lib/data/rates", () => ({
  resolveRate: async (benchmark: string, day: string, days: number) => {
    data.asked.push([benchmark, day, days]);
    return data.noRate ? null : { rate: "0.0369", rateBasedDate: day };
  },
}));
vi.mock("next/navigation", async () => ({
  ...(await import("@/lib/testing/mocks")).navigationMock,
  useRouter: () => ({}), usePathname: () => "/", useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const tranche = (id: string, no: number, day: string, amount: string, settled = "0.0000") => ({
  id, tranche_no: no, disbursement_date: day, margin_rate: "0.01500000", drawdown_amount: amount, settled_principal: settled,
  outstanding_principal: amount, status: "OPEN", last_period_end: null,
});
const txn = (line: number, tranche_id: string, over: Record<string, unknown>) => ({
  id: `x${line}`, line_no: line, tranche_id, txn_type: "DRAWDOWN", status: "POSTED", source_flag: "MANUAL", currency_code: "USD",
  disbursement_date: "2026-07-16", due_date: "2026-10-16", days: 92, drawdown_amount: "0.0000", settlement_principal: "0.0000",
  interest_base_amount: "0.0000", interest_amount: "0.0000", wht_amount: "0.0000", total_settlement: "0.0000", ...over,
});

beforeEach(() => {
  holder.db = createFakeDb({ facility_amendment: [], facility_approval: [], app_user: [], attachment: [], approval_log: [] });
  data.noRate = false;
  data.asked = [];
  data.facility = {
    id: "f1", agreement_number: "TL-1", party_name: "PT Uji", facility_type: "TERM_LOAN", currency_code: "USD", status: "ACTIVE",
    benchmark_type: "INDONIA", margin_rate: "0.01500000", initial_margin_rate: "0.01500000", end_date: "2032-12-31",
    plafond_amount: "18000000.0000", outstanding_amount: "12000000.0000", undrawn_amount: "6000000.0000", open_tranches: 2,
  };
  data.tranches = [tranche("a", 1, "2026-07-16", "8000000.0000"), tranche("b", 2, "2026-09-07", "4000000.0000")];
  data.txns = [
    txn(1, "a", { drawdown_amount: "8000000.0000" }),
    txn(2, "b", { drawdown_amount: "4000000.0000", disbursement_date: "2026-09-07" }),
    txn(3, "c", { drawdown_amount: "1111111.0000", status: "DRAFT" }),
    txn(4, "d", { drawdown_amount: "2222222.0000", status: "REVERSED" }),
    txn(5, "d", { drawdown_amount: "-2222222.0000", txn_type: "REVERSAL" }),
  ];
});

const render = async (sp: Record<string, string> = {}) =>
  renderToStaticMarkup(await FacilityDetail({ params: Promise.resolve({ id: "f1" }), searchParams: Promise.resolve({ tab: "jadwal", ...sp }) }));
const text = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
const region = (html: string, name: string) => new RegExp(`<section[^>]*aria-label="${name}"[^]*?</section>`).exec(html)?.[0] ?? "";
const links = (html: string) => [...html.matchAll(/<a\b([^>]*)>/g)].map((m) => m[1].replace(/&amp;/g, "&"));
const toggle = (html: string, label: string) => links(html).find((a) => a.includes(`aria-label="${label}"`)) ?? "";
const schedule = (html: string) => text(region(html, "Jadwal angsuran"));

describe("AC-1 periode sebelum pouring date", () => {
  it("tiap penarikan: periode, pokok, suku bunga, hari, bunga, pokok akhir; draft dan reversal tidak ikut", async () => {
    const html = await render();
    const a = text(region(html, "Penarikan 16 Jul 2026"));
    for (const part of ["16 Jul 2026 – 16 Jul 2027", "365", "8.000.000,00", "3,69% + 1,5% = 5,19%", "420.966,67", "357.821,67", "8.357.821,67", "169", "203.631,36", "8.530.908,32"]) expect(a).toContain(part);
    expect(text(region(html, "Penarikan 07 Sep 2026"))).toContain("4.238.313,35");
    expect(html).not.toContain("1.111.111");
    expect(html).not.toContain("2.222.222");
    expect(data.asked).toContainEqual(["INDONIA", "2026-07-14", 365]);
    expect(data.asked).toContainEqual(["INDONIA", "2026-09-03", 365]);
  });

  it("pelunasan terposting mengurangi pokok; selisih dengan posisi penarikan diberi catatan", async () => {
    data.txns.push(txn(6, "a", { txn_type: "SETTLEMENT", settlement_principal: "3000000.0000", due_date: "2027-01-01" }));
    data.tranches[0] = tranche("a", 1, "2026-07-16", "8000000.0000", "3000000.0000");
    const html = await render();
    expect(text(region(html, "Penarikan 16 Jul 2026"))).toContain("3.000.000,00");
    expect(html).not.toContain("tidak sama dengan posisi penarikan");
    data.tranches[0] = tranche("a", 1, "2026-07-16", "8000000.0000", "3500000.0000");
    expect(await render()).toContain("tidak sama dengan posisi penarikan");
  });
});

describe("AC-2 jadwal angsuran", () => {
  it("total pada pouring date dibagi 5, berakhir nol", async () => {
    const html = await render();
    expect(text(html)).toContain("Total pokok pada 01 Jan 2028 USD 12.769.221,68");
    const s = schedule(html);
    for (const part of ["01 Jan 2029", "01 Jan 2033", "2.553.844,34"]) expect(s).toContain(part);
    expect([...region(html, "Jadwal angsuran").matchAll(/<tr[^]*?<\/tr>/g)]).toHaveLength(7);
    expect(s).toMatch(/Total 0,00 12\.769\.221,68/);
  });
});

describe("AC-3 pengaturan", () => {
  it("nilai default tampil di formulir GET, tanpa aksi simpan", async () => {
    const html = await render();
    const form = /<form[^>]*aria-label="Pengaturan jadwal"[^]*?<\/form>/.exec(html)![0];
    expect(form).toMatch(/name="tab" value="jadwal"/);
    expect(form).toMatch(/name="pouring"[^>]*value="2028-01-01"/);
    expect(form).toMatch(/name="first"[^>]*value="2029-01-01"/);
    expect(form).toMatch(/name="n"[^>]*value="5"/);
    expect(form).not.toContain('method="post"');
  });

  it("pouring date, jatuh tempo pertama, dan jumlah angsuran mengubah jadwal", async () => {
    const html = await render({ pouring: "2028-07-01", first: "2029-07-01", n: "2" });
    expect([...region(html, "Jadwal angsuran").matchAll(/<tr[^]*?<\/tr>/g)]).toHaveLength(4);
    expect(schedule(html)).toContain("01 Jul 2030");
    expect(text(html)).toContain("Total pokok pada 01 Jul 2028");
  });

  it("menandai bunga dibayar lewat alamat, dan bisa dibatalkan", async () => {
    const label = "Tandai bunga 16 Jul 2026 – 16 Jul 2027 Penarikan 16 Jul 2026 sudah dibayar";
    const html = await render({ n: "4" });
    const href = toggle(html, label);
    expect(href).toContain("paid=a%3A2027-07-16");
    expect(href).toContain("n=4");
    expect(href).toContain("tab=jadwal");
    const paid = await render({ paid: "a:2027-07-16,zzz" });
    expect(text(paid)).toContain("USD 12.403.989,69");
    const undo = toggle(paid, "Batalkan tanda dibayar 16 Jul 2026 – 16 Jul 2027 Penarikan 16 Jul 2026");
    expect(undo).not.toContain("paid=");
  });

  it("isian tidak sah diganti nilai aman dengan catatan", async () => {
    for (const bad of [{ pouring: "2028-02-31" }, { pouring: "9999-01-01" }, { first: "2027-01-01" }, { n: "0" }, { n: "abc" }] as Record<string, string>[]) {
      const html = await render(bad);
      expect(text(html), JSON.stringify(bad)).toContain("Isian tidak sah");
      expect(schedule(html)).toContain("01 Jan 2029");
    }
    expect(text(await render())).not.toContain("Isian tidak sah");
  });
});

describe("AC-4 kejujuran tampilan", () => {
  it("label belum divalidasi beserta asumsi, bunga bruto, dan suku bunga proyeksi", async () => {
    const t = text(await render());
    for (const part of ["Belum divalidasi", "hari ÷ 360", "sebelum PPh", "proyeksi"]) expect(t).toContain(part);
  });

  it("jadwal melewati akhir fasilitas diberi peringatan", async () => {
    data.facility.end_date = "2033-12-31";
    expect(text(await render())).not.toContain("melewati akhir fasilitas");
    data.facility.end_date = "2028-03-31";
    expect(text(await render())).toContain("melewati akhir fasilitas (31 Mar 2028)");
  });

  it("suku bunga hilang tidak dianggap nol", async () => {
    data.noRate = true;
    const html = await render();
    expect(text(html)).toContain("Suku bunga 1 tahun tidak tersedia");
    expect(region(html, "Jadwal angsuran")).toBe("");
  });

  it("tanpa penarikan terposting, dan penarikan setelah pouring date, dinyatakan", async () => {
    const late = await render({ pouring: "2026-08-01", first: "2026-08-01" });
    expect(text(late)).toContain("Penarikan 07 Sep 2026 tidak ikut jadwal");
    data.txns = [];
    expect(text(await render())).toContain("Belum ada penarikan terposting");
  });
});

describe("AC-5 revolving tidak berubah", () => {
  it("tidak ada tab Jadwal; alamat tab=jadwal kembali ke kertas kerja", async () => {
    data.facility.facility_type = "REVOLVING";
    const html = await render();
    expect(html).not.toContain("tab=jadwal");
    expect(html).toContain("Filter penarikan");
    expect(data.asked).toEqual([]);
  });

  it("term loan punya tab Jadwal", async () => {
    const html = await render({ tab: "kertas-kerja" });
    expect(links(html).some((a) => a.includes("tab=jadwal"))).toBe(true);
    expect(data.asked).toEqual([]);
  });
});

describe("temuan review iterasi 1", () => {
  const settle = (line: number, amount: string, due_date: string) => txn(line, "a", { txn_type: "SETTLEMENT", settlement_principal: amount, due_date });

  it("pelunasan bisa ditelusuri: kolom di tabel angsuran dan pecahan pokok x hari", async () => {
    data.txns.push(settle(6, "3000000.0000", "2027-01-01"), settle(7, "2000000.0000", "2028-06-01"));
    data.tranches[0] = tranche("a", 1, "2026-07-16", "8000000.0000", "5000000.0000");
    const html = await render();
    const a = text(region(html, "Penarikan 16 Jul 2026"));
    expect(a).toContain("8.000.000,00 × 169 hari");
    expect(a).toContain("5.000.000,00 × 196 hari");
    const s = schedule(html);
    expect(s).toContain("Dilunasi");
    expect(s).toContain("2.000.000,00");
    expect(s).toMatch(/× 152 hari/);
  });

  it("menyebut bahwa angsuran dan bunga yang tercatat tidak dibaca", async () => {
    const t = text(await render());
    expect(t).toContain("bukan sebagai pembayaran angsuran");
    expect(t).toContain("Pembayaran bunga yang sudah tercatat tidak dibaca");
  });

  it("tanda dibayar tidak hilang saat pouring date berubah, dan yang tidak cocok disebut", async () => {
    const html = await render({ paid: "a:2028-01-01", pouring: "2028-05-01", first: "2028-05-01" });
    expect(text(html)).toContain("1 tanda dibayar tidak cocok");
    const form = /<form[^>]*aria-label="Pengaturan jadwal"[^]*?<\/form>/.exec(html)![0];
    expect(form).toMatch(/name="paid" value="a:2028-01-01"/);
    expect(links(html).some((x) => x.includes("a%3A2028-01-01"))).toBe(true);
    expect(text(await render({ paid: "a:2028-01-01" }))).not.toContain("tidak cocok");
    data.noRate = true;
    expect(await render({ paid: "a:2028-01-01" })).toMatch(/name="paid" value="a:2028-01-01"/);
  });

  it("parameter paid berulang tidak merusak halaman", async () => {
    const html = await render({ paid: ["a:2027-07-16", "b:2027-09-07"] as unknown as string });
    expect(text(html)).toContain("Batalkan");
  });
});
