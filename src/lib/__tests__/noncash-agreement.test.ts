import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeDb } from "@/lib/testing/fake-supabase";
import { holder } from "@/lib/testing/mocks";
import { closeNonCashAgreement, confirmNonCashAgreement, createNonCashAgreement } from "@/app/(app)/bank-loans/noncash-agreements/actions";
import { loadAgreement, loadAgreements } from "@/app/(app)/bank-loans/noncash-agreements/store";
import { agreementView, filterAgreements, nonCashDueItems, plafondTotals, type AgreementRow } from "@/lib/data/noncash";
import { missingApprovals, parseNonCashInput } from "@/lib/noncash-input";

const access = vi.hoisted(() => ({ denied: false }));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", async () => (await import("@/lib/testing/mocks")).supabaseMock);
vi.mock("@/lib/session", () => ({
  requirePermission: async () => {
    if (access.denied) throw new Error('Role Auditor tidak memiliki izin "facility.write" untuk tindakan ini.');
    return { user: { id: "u1", full_name: "Penguji" }, role: "TREASURY_ADMIN", roleLabel: "Treasury Admin" };
  },
}));
vi.mock("next/navigation", async () => (await import("@/lib/testing/mocks")).navigationMock);
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/today", () => ({ today: () => "2026-06-10" }));

const valid = {
  bank_id: "b1", agreement_number: "NC-001", facility_type: "SKBDN_LC", currency_code: "IDR", plafond_amount: "5000000000", start_date: "2026-01-01",
  end_date: "2027-01-01", borrowing_ok: "on", boc_ok: "on", notes: "uji",
};
const form = (values: Record<string, string>) => {
  const fd = new FormData();
  Object.entries(values).forEach(([k, v]) => fd.set(k, v));
  return fd;
};
async function outcome(run: Promise<unknown>) {
  try {
    return { state: (await run) as { error?: string } | undefined };
  } catch (e) {
    const m = /^REDIRECT (.+)$/.exec(e instanceof Error ? e.message : "");
    if (!m) throw e;
    const u = new URL(m[1], "http://x");
    return { path: u.pathname, ok: u.searchParams.get("ok"), err: u.searchParams.get("err") };
  }
}
const rows = () => holder.db!.tables.bank_noncash_agreement ?? [];
const row = (id: string, over: Partial<AgreementRow> = {}): AgreementRow => ({
  id, bank_id: "b1", agreement_number: `NC-${id}`, facility_type: "BANK_GARANSI", currency_code: "IDR", plafond_amount: "1000000", start_date: "2026-01-01",
  end_date: "2027-01-01", borrowing_approval_ok: true, boc_approval_ok: true, status: "ACTIVE", bank: { name: "Bank A" }, ...over,
});
const approvalDocs = (entity: string, id: string) =>
  ["BORROWING_APPROVAL", "BOC_APPROVAL"].map((category) => ({ id: `${id}-${category}`, entity_type: entity, entity_id: id, category, file_name: `${category}.pdf`, is_deleted: false }));

const seedDb = (tables: Record<string, Record<string, unknown>[]> = {}) =>
  (holder.db = createFakeDb({ bank: [{ id: "b1", name: "Bank A", is_deleted: false, is_active: true }], ...tables }));

beforeEach(() => {
  access.denied = false;
  seedDb();
});

describe("AC-2 membaca isian fasilitas non-cash", () => {
  it("menerima isian yang sah dan menurunkan status dari centang", () => {
    expect(parseNonCashInput(valid)).toMatchObject({ bankId: "b1", type: "SKBDN_LC", currency: "IDR", plafond: "5000000000", approved: true, notes: "uji" });
    expect(parseNonCashInput({ ...valid, boc_ok: "" }).approved).toBe(false);
    expect(parseNonCashInput({ ...valid, borrowing_ok: "", boc_ok: "" })).toMatchObject({ approved: false, borrowingOk: false, bocOk: false });
  });

  it("menolak tanggal akhir yang sudah lewat hanya bila tanggal acuan diberikan", () => {
    expect(() => parseNonCashInput({ ...valid, start_date: "2024-01-01", end_date: "2025-01-01" }, "2026-06-10")).toThrow(/sudah lewat/);
    expect(parseNonCashInput({ ...valid, end_date: "2026-06-10", start_date: "2026-01-01" }, "2026-06-10").end).toBe("2026-06-10");
    expect(parseNonCashInput({ ...valid, start_date: "2024-01-01", end_date: "2025-01-01" }).end).toBe("2025-01-01");
  });

  it.each([
    ["tanpa bank", { bank_id: "" }, /Pilih bank/],
    ["tanpa nomor perjanjian", { agreement_number: "  " }, /Nomor perjanjian wajib/],
    ["nomor perjanjian terlalu panjang", { agreement_number: "x".repeat(101) }, /terlalu panjang/],
    ["jenis di luar tiga", { facility_type: "REVOLVING" }, /SKBDN/],
    ["mata uang lain", { currency_code: "EUR" }, /IDR atau USD/],
    ["plafon dengan koma", { plafond_amount: "5,000" }, /Plafon/],
    ["plafon eksponen", { plafond_amount: "1e9" }, /Plafon/],
    ["plafon huruf", { plafond_amount: "banyak" }, /Plafon/],
    ["plafon nol", { plafond_amount: "0" }, /lebih dari nol/],
    ["plafon lebih dari 4 desimal", { plafond_amount: "1.00001" }, /4 angka/],
    ["plafon terlalu besar", { plafond_amount: "9".repeat(20) }, /terlalu besar/],
    ["tanggal mulai mustahil", { start_date: "2026-02-30" }, /bukan tanggal yang valid/],
    ["tanggal akhir kosong", { end_date: "" }, /bukan tanggal yang valid/],
    ["akhir sama dengan mulai", { end_date: "2026-01-01" }, /setelah tanggal mulai/],
    ["akhir sebelum mulai", { end_date: "2025-12-31" }, /setelah tanggal mulai/],
  ])("menolak isian dengan %s", (_label, over, message) => {
    expect(() => parseNonCashInput({ ...valid, ...over })).toThrow(message);
  });

  it("menyebut persetujuan yang belum dicentang", () => {
    expect(missingApprovals({ borrowing_ok: "on" })).toEqual(["BOC Approval"]);
    expect(missingApprovals({})).toEqual(["Borrowing Approval", "BOC Approval"]);
    expect(missingApprovals({ borrowing_ok: "on", boc_ok: "on" })).toEqual([]);
  });
});

describe("AC-2 menyimpan dan mengonfirmasi", () => {
  it("selalu menyimpan DRAFT dengan centang kosong dan mencatat pembuatnya", async () => {
    const r = await outcome(createNonCashAgreement(undefined, form(valid)));
    expect(r.path).toMatch(/^\/bank-loans\/noncash-agreements\/bank_noncash_agreement-/);
    expect(r.ok).toBe("Fasilitas non-cash tersimpan.");
    expect(rows()[0]).toMatchObject({
      agreement_number: "NC-001", facility_type: "SKBDN_LC", status: "DRAFT", borrowing_approval_ok: false, boc_approval_ok: false, plafond_amount: "5000000000", created_by: "u1",
    });
  });

  it.each([["borrowing_ok"], ["boc_ok"]])("tetap DRAFT bila centang %s kosong", async (box) => {
    const { [box]: _drop, ...partial } = valid as Record<string, string>;
    void _drop;
    await outcome(createNonCashAgreement(undefined, form(partial)));
    expect(rows()[0]).toMatchObject({ status: "DRAFT" });
  });

  it("menolak nomor perjanjian yang sama dengan menyebut nomornya, tanpa baris kedua", async () => {
    await outcome(createNonCashAgreement(undefined, form(valid)));
    const r = await outcome(createNonCashAgreement(undefined, form(valid)));
    expect(r.state?.error).toBe("Nomor perjanjian NC-001 sudah dipakai.");
    expect(rows()).toHaveLength(1);
  });

  it("menolak bank yang tidak ada atau sudah dihapus", async () => {
    expect((await outcome(createNonCashAgreement(undefined, form({ ...valid, bank_id: "tidak-ada" })))).state?.error).toMatch(/Bank tidak ditemukan/);
    seedDb({ bank: [{ id: "b1", name: "Bank A", is_deleted: true, is_active: true }] });
    expect((await outcome(createNonCashAgreement(undefined, form(valid)))).state?.error).toMatch(/Bank tidak ditemukan/);
    expect(rows()).toHaveLength(0);
  });

  it("kegagalan menyimpan tidak meninggalkan baris dan pesannya dilaporkan", async () => {
    holder.db!.failNext("bank_noncash_agreement", "insert", "koneksi putus");
    const r = await outcome(createNonCashAgreement(undefined, form(valid)));
    expect(r.state?.error).toBe("koneksi putus");
    expect(rows()).toHaveLength(0);
  });

  it("mengonfirmasi DRAFT dengan kedua centang menjadi ACTIVE", async () => {
    seedDb({ bank_noncash_agreement: [{ ...row("d1", { status: "DRAFT", borrowing_approval_ok: false, boc_approval_ok: false }), is_deleted: false }], attachment: approvalDocs("BANK_NONCASH_AGREEMENT", "d1") });
    const r = await outcome(confirmNonCashAgreement(form({ id: "d1", borrowing_ok: "on", boc_ok: "on" })));
    expect(r.ok).toBe("Fasilitas dikonfirmasi dan aktif.");
    expect(rows()[0]).toMatchObject({ status: "ACTIVE", borrowing_approval_ok: true, boc_approval_ok: true, updated_by: "u1" });
  });

  it("konfirmasi dengan satu centang ditolak dan tidak mengubah apa pun", async () => {
    seedDb({ bank_noncash_agreement: [{ ...row("d1", { status: "DRAFT", borrowing_approval_ok: false, boc_approval_ok: false }), is_deleted: false }] });
    const r = await outcome(confirmNonCashAgreement(form({ id: "d1", borrowing_ok: "on" })));
    expect(r.err).toMatch(/Belum dicentang: BOC Approval/);
    expect(rows()[0]).toMatchObject({ status: "DRAFT" });
  });

  it("menolak konfirmasi fasilitas yang bukan DRAFT atau yang tidak ada", async () => {
    seedDb({ bank_noncash_agreement: [{ ...row("a1"), is_deleted: false }] });
    expect((await outcome(confirmNonCashAgreement(form({ id: "a1", borrowing_ok: "on", boc_ok: "on" })))).err).toMatch(/bukan DRAFT/);
    expect((await outcome(confirmNonCashAgreement(form({ id: "tidak-ada", borrowing_ok: "on", boc_ok: "on" })))).err).toMatch(/tidak ditemukan/);
  });

  it("menolak menyimpan dan mengonfirmasi fasilitas yang tanggal akhirnya sudah lewat", async () => {
    const r = await outcome(createNonCashAgreement(undefined, form({ ...valid, start_date: "2024-01-01", end_date: "2025-01-01" })));
    expect(r.state?.error).toMatch(/sudah lewat/);
    expect(rows()).toHaveLength(0);
    seedDb({ bank_noncash_agreement: [{ ...row("old", { status: "DRAFT", borrowing_approval_ok: false, boc_approval_ok: false, end_date: "2026-05-31" }), is_deleted: false }] });
    expect((await outcome(confirmNonCashAgreement(form({ id: "old", borrowing_ok: "on", boc_ok: "on" })))).err).toMatch(/sudah lewat/);
    expect(rows()[0]).toMatchObject({ status: "DRAFT" });
  });

  it("menutup fasilitas ACTIVE dan hanya mengubah status dan pencatat perubahan", async () => {
    seedDb({ bank_noncash_agreement: [{ ...row("a1"), is_deleted: false }] });
    const r = await outcome(closeNonCashAgreement(form({ id: "a1" })));
    expect(r.ok).toBe("Fasilitas ditutup.");
    expect(rows()[0]).toMatchObject({ status: "CLOSED", updated_by: "u1", plafond_amount: "1000000", end_date: "2027-01-01", borrowing_approval_ok: true });
  });

  it.each(["DRAFT", "CLOSED", "CANCELLED"])("menolak menutup fasilitas berstatus %s dan fasilitas yang tidak ada", async (status) => {
    seedDb({ bank_noncash_agreement: [{ ...row("s1", { status }), is_deleted: false }] });
    expect((await outcome(closeNonCashAgreement(form({ id: "s1" })))).err).toMatch(/hanya fasilitas ACTIVE/);
    expect(rows()[0]).toMatchObject({ status });
    expect((await outcome(closeNonCashAgreement(form({ id: "tidak-ada" })))).err).toMatch(/tidak ditemukan/);
  });

  it("menolak pengguna tanpa izin menulis untuk menyimpan dan mengonfirmasi", async () => {
    access.denied = true;
    await expect(createNonCashAgreement(undefined, form(valid))).rejects.toThrow(/izin "facility.write"/);
    await expect(confirmNonCashAgreement(form({ id: "d1", borrowing_ok: "on", boc_ok: "on" }))).rejects.toThrow(/izin "facility.write"/);
    await expect(closeNonCashAgreement(form({ id: "d1" }))).rejects.toThrow(/izin "facility.write"/);
    expect(rows()).toHaveLength(0);
  });
});

describe("AC-3 daftar, filter, dan total", () => {
  const list = [
    row("1", { currency_code: "USD", plafond_amount: "100", status: "ACTIVE" }),
    row("2", { currency_code: "IDR", plafond_amount: "5000", status: "ACTIVE" }),
    row("3", { currency_code: "IDR", plafond_amount: "7000", status: "DRAFT", borrowing_approval_ok: false, boc_approval_ok: false }),
    row("4", { currency_code: "USD", plafond_amount: "50.5", status: "ACTIVE", bank: { name: "Bank Lain" } }),
  ];

  it("total plafon per mata uang hanya menghitung fasilitas aktif dan tidak mencampur USD dengan IDR", () => {
    const views = list.map((r) => agreementView(r, "2026-06-10"));
    expect(plafondTotals(views)).toEqual([
      { currency: "USD", count: 2, plafond: "150.5000" },
      { currency: "IDR", count: 1, plafond: "5000.0000" },
    ]);
    expect(plafondTotals([])).toEqual([]);
  });

  it("fasilitas ACTIVE yang sudah berakhir dan fasilitas CLOSED tidak masuk total plafon aktif", () => {
    const views = [
      row("1", { currency_code: "IDR", plafond_amount: "100", end_date: "2027-01-01" }),
      row("2", { currency_code: "IDR", plafond_amount: "900", end_date: "2026-05-31" }),
      row("3", { currency_code: "IDR", plafond_amount: "700", status: "CLOSED" }),
    ].map((r) => agreementView(r, "2026-06-10"));
    expect(plafondTotals(views)).toEqual([{ currency: "IDR", count: 1, plafond: "100.0000" }]);
    expect(plafondTotals(views.slice(1))).toEqual([]);
  });

  it("filter mencari bank dan nomor tanpa membedakan huruf besar kecil, dan menyaring mata uang", () => {
    const views = list.map((r) => agreementView(r, "2026-06-10"));
    expect(filterAgreements(views, { q: "BANK LAIN" }).map((v) => v.id)).toEqual(["4"]);
    expect(filterAgreements(views, { q: "nc-2" }).map((v) => v.id)).toEqual(["2"]);
    expect(filterAgreements(views, { ccy: "USD" }).map((v) => v.id)).toEqual(["1", "4"]);
    expect(filterAgreements(views, {})).toHaveLength(4);
  });

  it("menghitung sisa hari dan menandai fasilitas yang sudah berakhir", () => {
    expect(agreementView(row("1"), "2026-12-22")).toMatchObject({ daysLeft: 10, ended: false });
    expect(agreementView(row("1"), "2027-01-11")).toMatchObject({ daysLeft: -10, ended: true });
  });

  it("memuat fasilitas yang tidak dihapus, lebih dari 1000 baris, dan id yang tidak ada bernilai kosong", async () => {
    const many = Array.from({ length: 1200 }, (_, i) => ({ ...row(`r${i}`, { agreement_number: `N${String(i).padStart(4, "0")}` }), is_deleted: false }));
    seedDb({ bank_noncash_agreement: [...many, { ...row("gone"), is_deleted: true }] });
    const loaded = await loadAgreements();
    expect(loaded).toHaveLength(1200);
    expect(loaded[0].agreement_number).toBe("N0000");
    expect(await loadAgreement("r5")).toMatchObject({ id: "r5" });
    expect(await loadAgreement("gone")).toBeNull();
    expect(await loadAgreement("tidak-ada")).toBeNull();
  });

  it("tabel kosong memberi daftar kosong", async () => {
    expect(await loadAgreements()).toEqual([]);
  });
});

describe("AC-4 jatuh tempo", () => {
  it("memuat hanya fasilitas ACTIVE pada tanggal akhirnya, berurutan, dengan plafon", () => {
    const items = nonCashDueItems([
      row("late", { end_date: "2027-06-01" }),
      row("soon", { end_date: "2026-07-01", plafond_amount: "250" }),
      row("draft", { status: "DRAFT", borrowing_approval_ok: false, boc_approval_ok: false }),
      row("closed", { status: "CLOSED" }),
      row("cancelled", { status: "CANCELLED" }),
    ], "2026-06-10");
    expect(items.map((i) => i.id)).toEqual(["soon", "late"]);
    expect(items[0]).toMatchObject({ agreement: "NC-soon", bank: "Bank A", currency: "IDR", plafond: "250.0000", due: "2026-07-01", days: 21 });
  });

  it("fasilitas yang sudah berakhir bernilai hari negatif sehingga tampil sebagai terlambat", () => {
    expect(nonCashDueItems([row("old", { end_date: "2026-05-31" })], "2026-06-10")[0].days).toBe(-10);
  });

  it("setiap baris punya kunci unik dan daftar kosong aman", () => {
    const items = nonCashDueItems([row("a"), row("b")], "2026-06-10");
    expect(new Set(items.map((i) => i.key)).size).toBe(2);
    expect(nonCashDueItems([], "2026-06-10")).toEqual([]);
  });
});
