import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeDb } from "@/lib/testing/fake-supabase";
import { holder } from "@/lib/testing/mocks";
import { confirmCashFacility, createCashFacility, discardCashDraft, updateCashDraft } from "@/app/(app)/bank-loans/cash/actions";
import { listFacilities, loadDetail } from "@/app/(app)/bank-loans/cash/store";
import { confirmNonCashAgreement, createNonCashAgreement, discardNonCashDraft, updateNonCashDraft } from "@/app/(app)/bank-loans/noncash-agreements/actions";
import { loadAgreement, loadAgreements } from "@/app/(app)/bank-loans/noncash-agreements/store";
import { loadCashInputs, loadCashOverview } from "@/lib/data/bank-cash-load";
import { parseFacilityInput } from "@/lib/bank-cash-input";
import { cashFormValues, nonCashFormValues, type CashDraftRow } from "@/lib/data/draft-values";
import { parseNonCashInput } from "@/lib/noncash-input";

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

const SEEN = "2026-06-01T00:00:00+00:00";

const cashRow = {
  id: "c1", bank_id: "b1", agreement_number: "BNK-DRAF", currency_code: "IDR", facility_type: "REVOLVING", plafond_amount: "1000000000.0000",
  start_date: "2026-01-01", end_date: "2028-12-31", margin_1m: "0.01500000", margin_3m: null, margin_6m: "0.01750000", arrangement_fee: "2500000.0000",
  fee_basis: null,
  fee_tiers: { UNDRAWN: [{ minRatio: "0.5", rate: "0.002" }, { minRatio: "0", rate: "0.001" }], UTILIZATION: [{ minRatio: "0", rate: "0.0015" }] },
  fee_payment_days: ["05-25", "11-25"], status: "DRAFT", borrowing_approval_ok: false, boc_approval_ok: false, notes: "catatan", is_deleted: false,
  updated_at: null,
};
const nonRow = {
  id: "n1", bank_id: "b1", agreement_number: "NC-DRAF", facility_type: "SKBDN_LC", currency_code: "USD", plafond_amount: "5000000.5000",
  start_date: "2026-01-01", end_date: "2027-01-01", borrowing_approval_ok: false, boc_approval_ok: false, status: "DRAFT", notes: null,
  is_deleted: false, updated_at: SEEN,
};

type Values = Record<string, string>;
const form = (values: Values) => {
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

const cases = [
  {
    name: "bank cash", table: "bank_cash_facility", entity: "BANK_CASH_FACILITY", row: cashRow, list: "/bank-loans/cash",
    create: createCashFacility, update: updateCashDraft, discard: discardCashDraft, confirm: confirmCashFacility,
    feeds: async () => [...(await loadCashInputs()), ...(await loadCashOverview()).inputs].map((i) => i.row.agreement_number),
    values: () => cashFormValues(cashRow as unknown as CashDraftRow), seen: "",
    invalid: { plafond_amount: "0" }, invalidMessage: /lebih dari nol/,
    listed: async () => (await listFacilities("2026-06-10")).map((f) => f.agreementNumber),
    detail: (id: string) => loadDetail(id, "2026-06-10"),
  },
  {
    name: "non-cash", table: "bank_noncash_agreement", entity: "BANK_NONCASH_AGREEMENT", row: nonRow, list: "/bank-loans/noncash-agreements",
    create: createNonCashAgreement, update: updateNonCashDraft, discard: discardNonCashDraft, confirm: confirmNonCashAgreement,
    feeds: async () => (await loadAgreements()).map((a) => a.agreement_number),
    values: () => nonCashFormValues({ ...nonRow, bank: { name: "Bank A" } }), seen: SEEN,
    invalid: { start_date: "2024-01-01", end_date: "2025-01-01" }, invalidMessage: /sudah lewat/,
    listed: async () => (await loadAgreements()).map((a) => a.agreement_number),
    detail: (id: string) => loadAgreement(id),
  },
];

const seed = () =>
  (holder.db = createFakeDb({
    bank: [{ id: "b1", name: "Bank A", is_deleted: false, is_active: true }],
    attachment: [["BANK_CASH_FACILITY", "c1"], ["BANK_NONCASH_AGREEMENT", "n1"]].flatMap(([entity, id]) =>
      ["BORROWING_APPROVAL", "BOC_APPROVAL"].map((category) => ({ id: `${id}-${category}`, entity_type: entity, entity_id: id, category, file_name: `${category}.pdf`, is_deleted: false }))),
    bank_cash_facility: [structuredClone(cashRow), { ...structuredClone(cashRow), id: "c2", agreement_number: "BNK-LAIN" }],
    bank_noncash_agreement: [structuredClone(nonRow), { ...structuredClone(nonRow), id: "n2", agreement_number: "NC-LAIN" }],
  }));

beforeEach(() => {
  access.denied = false;
  seed();
});

describe("AC-4 isi form ubah", () => {
  it("menampilkan persen, tingkat tarif, dan tanggal bayar sesuai simpanan", () => {
    expect(cashFormValues(cashRow as unknown as CashDraftRow)).toMatchObject({
      plafond_amount: "1000000000", arrangement_fee: "2500000", margin_1m_pct: "1.5", margin_3m_pct: "", margin_6m_pct: "1.75",
      fee_basis: "", tiers_undrawn: "50 ; 0.2\n0 ; 0.1", tiers_utilization: "0 ; 0.15", fee_payment_days: "05-25, 11-25", notes: "catatan",
    });
  });

  it("simpan tanpa perubahan menghasilkan nilai yang sama", () => {
    const parsed = parseFacilityInput(cashFormValues(cashRow as unknown as CashDraftRow));
    expect(parsed).toMatchObject({
      plafond: "1000000000", margins: { "1M": "0.015", "6M": "0.0175" }, arrangementFee: "2500000", feeBasis: null,
      feeTiers: cashRow.fee_tiers, feePaymentDays: cashRow.fee_payment_days, approved: false, notes: "catatan",
    });
    expect(parseNonCashInput(nonCashFormValues({ ...nonRow, bank: null }), "2026-06-10")).toMatchObject({
      bankId: "b1", type: "SKBDN_LC", currency: "USD", plafond: "5000000.5", approved: false, notes: null,
    });
  });
});

describe.each(cases)("draf $name", (c) => {
  const rows = () => holder.db!.tables[c.table];
  const draft = () => rows()[0];
  const submit = (over: Values = {}) => outcome(c.update(undefined, form({ ...c.values(), id: String(c.row.id), seen: c.seen, ...over })));
  const throwAway = (id = String(c.row.id), seen = c.seen) => outcome(c.discard(form({ id, seen })));
  const untouched = () => structuredClone(draft());
  const confirm = (seen = c.seen) => outcome(c.confirm(form({ id: String(c.row.id), seen, borrowing_ok: "on", boc_ok: "on" })));
  const changeBeforeWrite = (change: Record<string, unknown>) => {
    const real = holder.db!.from;
    holder.db!.from = (table: string) => {
      const query = real(table);
      if (table !== c.table) return query;
      const update = query.update;
      query.update = (patch) => {
        Object.assign(draft(), change);
        return update(patch);
      };
      return query;
    };
  };

  describe("AC-2 ubah", () => {
    it("menyimpan perubahan dan tetap DRAFT, nomor sendiri tidak dianggap dobel", async () => {
      const res = await submit({ plafond_amount: "7000", notes: "diubah" });
      expect(res).toMatchObject({ path: `${c.list}/${c.row.id}`, ok: "Draf disimpan." });
      expect(draft()).toMatchObject({ agreement_number: c.row.agreement_number, plafond_amount: "7000", notes: "diubah", status: "DRAFT", updated_by: "u1" });
      expect(draft().updated_at).not.toBe(c.row.updated_at);
    });

    it("tidak pernah menjadi ACTIVE lewat ubah, juga bila centang dikirim", async () => {
      await submit({ borrowing_ok: "on", boc_ok: "on" });
      expect(draft()).toMatchObject({ status: "DRAFT", borrowing_approval_ok: false, boc_approval_ok: false });
    });

    it("menolak isian tidak sah tanpa mengubah apa pun", async () => {
      const before = untouched();
      const res = await submit(c.invalid as unknown as Values);
      expect(res.state?.error).toMatch(c.invalidMessage);
      expect(draft()).toEqual(before);
    });

    it("menolak bank yang tidak ada", async () => {
      const before = untouched();
      expect((await submit({ bank_id: "tidak-ada" })).state?.error).toMatch(/Bank tidak ditemukan/);
      expect(draft()).toEqual(before);
    });

    it("menolak nomor milik fasilitas lain dengan menyebut nomornya", async () => {
      const before = untouched();
      const other = String(rows()[1].agreement_number);
      expect((await submit({ agreement_number: other })).state?.error).toBe(`Nomor perjanjian ${other} sudah dipakai.`);
      expect(draft()).toEqual(before);
    });

    it("menolak form yang sudah basi", async () => {
      draft().updated_at = "2026-06-09T00:00:00+00:00";
      const before = untouched();
      expect((await submit()).state?.error).toMatch(/diubah atau diproses pengguna lain/);
      expect(draft()).toEqual(before);
    });

    it("menolak fasilitas yang bukan draf", async () => {
      draft().status = "ACTIVE";
      const before = untouched();
      expect((await submit()).state?.error).toMatch(/hanya draf/);
      expect(draft()).toEqual(before);
    });

    it("melaporkan galat simpan", async () => {
      holder.db!.failNext(c.table, "update", "koneksi putus");
      expect((await submit()).state?.error).toBe("koneksi putus");
    });

    it("menolak pengguna tanpa izin tulis", async () => {
      access.denied = true;
      const before = untouched();
      await expect(submit()).rejects.toThrow(/facility\.write/);
      expect(draft()).toEqual(before);
    });
  });

  describe("AC-2 konfirmasi dan penulisan bersamaan", () => {
    it("mengonfirmasi draf yang tidak berubah", async () => {
      expect((await confirm()).ok).toMatch(/dikonfirmasi/);
      expect(draft()).toMatchObject({ status: "ACTIVE", borrowing_approval_ok: true, boc_approval_ok: true });
    });

    it("menolak konfirmasi dari halaman yang dibuka sebelum draf diubah", async () => {
      await submit({ plafond_amount: "7000" });
      const before = untouched();
      expect((await confirm()).err).toMatch(/diubah atau diproses pengguna lain/);
      expect(draft()).toEqual(before);
    });

    it.each([
      ["diubah", { updated_at: "2026-06-09T00:00:00+00:00" }],
      ["dikonfirmasi", { status: "ACTIVE" }],
    ])("tidak menimpa draf yang %s di antara baca dan tulis", async (_label, change) => {
      for (const run of [() => submit({ plafond_amount: "7000" }), () => confirm()]) {
        seed();
        changeBeforeWrite(change);
        const res = await run();
        expect("err" in res ? res.err : res.state?.error).toMatch(/diubah atau diproses pengguna lain/);
        expect(draft()).toEqual({ ...structuredClone(c.row), ...change });
      }
    });

    it("tidak membuang draf yang dikonfirmasi di antara baca dan tulis", async () => {
      changeBeforeWrite({ status: "ACTIVE" });
      expect((await throwAway()).err).toMatch(/diubah atau diproses pengguna lain/);
      expect(draft()).toMatchObject({ status: "ACTIVE", is_deleted: false });
    });
  });

  describe("AC-3 buang", () => {
    it("menolak halaman yang dibuka sebelum draf diubah", async () => {
      await submit({ plafond_amount: "7000" });
      const before = untouched();
      expect((await throwAway()).err).toMatch(/diubah atau diproses pengguna lain/);
      expect(draft()).toEqual(before);
    });

    it("menandai CANCELLED dan terhapus, hilang dari daftar dan detail", async () => {
      expect(await c.listed()).toContain(c.row.agreement_number);
      const res = await throwAway();
      expect(res).toMatchObject({ path: c.list });
      expect(res.ok).toMatch(/Draf dibuang/);
      expect(draft()).toMatchObject({ status: "CANCELLED", is_deleted: true, updated_by: "u1" });
      expect(await c.listed()).not.toContain(c.row.agreement_number);
      expect(await c.feeds()).not.toContain(c.row.agreement_number);
      expect(await c.detail(String(c.row.id))).toBeNull();
    });

    it("nomornya bisa dipakai fasilitas baru", async () => {
      const input = { ...c.values(), borrowing_ok: "on", boc_ok: "on" };
      expect((await outcome(c.create(undefined, form(input)))).state?.error).toMatch(/sudah dipakai/);
      await throwAway();
      const res = await outcome(c.create(undefined, form(input)));
      expect(res.state?.error).toBeUndefined();
      expect(rows().filter((r) => r.agreement_number === c.row.agreement_number)).toHaveLength(2);
    });

    it("menolak fasilitas yang bukan draf", async () => {
      draft().status = "ACTIVE";
      const before = untouched();
      expect((await throwAway()).err).toMatch(/hanya draf/);
      expect(draft()).toEqual(before);
    });

    it("draf yang sudah dibuang tidak bisa dibuang atau diubah lagi", async () => {
      await throwAway();
      expect((await throwAway()).err).toMatch(/tidak ditemukan/);
      expect((await submit()).state?.error).toMatch(/tidak ditemukan/);
    });

    it("menolak pengguna tanpa izin tulis", async () => {
      access.denied = true;
      const before = untouched();
      await expect(throwAway()).rejects.toThrow(/facility\.write/);
      expect(draft()).toEqual(before);
    });
  });
});
