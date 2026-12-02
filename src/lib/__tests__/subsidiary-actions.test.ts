import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeDb } from "@/lib/testing/fake-supabase";
import { holder } from "@/lib/testing/mocks";
import { saveSubsidiaryLoan, uploadSubsidiaryCsv } from "@/app/(app)/intercompany/subsidiary-loans/actions";
import { loadSubsidiaryRows, loadUserNames } from "@/app/(app)/intercompany/subsidiary-loans/store";

const access = vi.hoisted(() => ({ denied: false }));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", async () => (await import("@/lib/testing/mocks")).supabaseMock);
vi.mock("@/lib/session", () => ({
  requirePermission: async () => {
    if (access.denied) throw new Error('Role Auditor tidak memiliki izin "facility.write" untuk tindakan ini.');
    return { user: { id: "u1", full_name: "Penguji" }, role: "TREASURY_ADMIN", roleLabel: "Treasury Admin" };
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

const HEADER = "pemberi,penerima,mata_uang,plafon,outstanding,jatuh_tempo";
const csvFile = (...lines: string[]) => new File([[HEADER, ...lines].join("\n")], "rekap.csv", { type: "text/csv" });
const form = (file?: File) => {
  const fd = new FormData();
  if (file) fd.set("file", file);
  return fd;
};
const manual = (over: Record<string, string> = {}) => {
  const fd = new FormData();
  const values = { pemberi: "PT Tuah Turangga Agung", penerima: "PT ABB", mata_uang: "USD", plafon: "25000000", outstanding: "8000000", jatuh_tempo: "2027-03-31", ...over };
  Object.entries(values).forEach(([k, v]) => fd.set(k, v));
  return fd;
};
const stored = () => (holder.db!.tables.subsidiary_loan_summary ?? []).map((r) => ({
  lender: r.lender_name, borrower: r.borrower_name, ccy: r.currency_code, plafond: r.plafond_amount, outstanding: r.outstanding_amount, maturity: r.maturity_date,
}));
const existing = (over: Record<string, unknown> = {}) => ({
  id: "x1", lender_name: "PT Tuah Turangga Agung", borrower_name: "PT ABB", lender_key: "pt tuah turangga agung", borrower_key: "pt abb", currency_code: "USD",
  plafond_amount: "25000000", outstanding_amount: "8000000", maturity_date: "2027-03-31", created_at: "2026-01-01T00:00:00Z", created_by: "u0", updated_at: null, updated_by: null, ...over,
});

beforeEach(() => {
  access.denied = false;
  holder.db = createFakeDb({});
});

describe("AC-3 unggah CSV", () => {
  it("menambah baris baru dan mencatat siapa yang membuatnya", async () => {
    const r = await uploadSubsidiaryCsv(undefined, form(csvFile("PT A,PT B,usd,1000,100,2027-01-01", "PT C,PT D,IDR,5000,0,2027-06-30")));
    expect(r?.report).toMatchObject({ added: 2, updated: 0, unchanged: 0, rejected: [] });
    expect(stored()).toHaveLength(2);
    expect(holder.db!.tables.subsidiary_loan_summary[0]).toMatchObject({ lender_key: "pt a", borrower_key: "pt b", currency_code: "USD", created_by: "u1" });
  });

  it("memperbarui baris yang kuncinya sama walau beda huruf besar kecil dan spasi, dan tidak menambah baris kedua", async () => {
    holder.db = createFakeDb({ subsidiary_loan_summary: [existing()] });
    const r = await uploadSubsidiaryCsv(undefined, form(csvFile(" pt tuah turangga agung , PT ABB ,usd,30000000,9500000,2027-09-30")));
    expect(r?.report).toMatchObject({ added: 0, updated: 1, unchanged: 0 });
    expect(stored()).toEqual([{ lender: "PT Tuah Turangga Agung", borrower: "PT ABB", ccy: "USD", plafond: "30000000", outstanding: "9500000", maturity: "2027-09-30" }]);
    expect(holder.db!.tables.subsidiary_loan_summary[0]).toMatchObject({ updated_by: "u1" });
  });

  it("baris tabel yang tidak ada di unggahan tidak dihapus dan tidak diubah", async () => {
    holder.db = createFakeDb({ subsidiary_loan_summary: [existing(), existing({ id: "x2", lender_name: "PT Lama", lender_key: "pt lama", borrower_name: "PT Lama 2", borrower_key: "pt lama 2" })] });
    await uploadSubsidiaryCsv(undefined, form(csvFile("PT A,PT B,IDR,1000,100,2027-01-01")));
    expect(stored().map((r) => r.lender)).toEqual(["PT Tuah Turangga Agung", "PT Lama", "PT A"]);
    expect(holder.db!.tables.subsidiary_loan_summary[1]).toMatchObject({ plafond_amount: "25000000", updated_by: null });
  });

  it("kunci yang sama tetapi mata uang berbeda adalah baris lain", async () => {
    holder.db = createFakeDb({ subsidiary_loan_summary: [existing()] });
    const r = await uploadSubsidiaryCsv(undefined, form(csvFile("PT Tuah Turangga Agung,PT ABB,IDR,100,0,2027-01-01")));
    expect(r?.report).toMatchObject({ added: 1, updated: 0 });
    expect(stored()).toHaveLength(2);
  });

  it("baris tidak valid ditolak dengan nomor baris dan alasan, baris valid tetap tersimpan", async () => {
    const r = await uploadSubsidiaryCsv(undefined, form(csvFile("PT A,PT B,IDR,1000,100,2027-01-01", "PT C,PT D,IDR,seribu,0,2027-01-01", "PT E,PT F,USD,50,60,2027-01-01", "PT G,PT H,USD,70,0,2027-02-30", "PT I,PT J,USD,5,1,2027-05-05")));
    expect(r?.report).toMatchObject({ added: 2, updated: 0 });
    expect(r?.report?.rejected.map((x) => x.line)).toEqual([3, 4, 5]);
    expect(r?.report?.rejected[0].reasons.join(" ")).toMatch(/Plafon/);
    expect(r?.report?.rejected[1].reasons.join(" ")).toMatch(/melebihi plafon/);
    expect(stored().map((x) => x.lender)).toEqual(["PT A", "PT I"]);
    expect(r?.ok).toMatch(/2 ditambah.*3 ditolak/);
  });

  it("mengunggah berkas yang sama dua kali menghasilkan tabel yang sama", async () => {
    const file = () => csvFile("PT A,PT B,IDR,1000,100,2027-01-01", "PT C,PT D,USD,50,5,2027-03-03");
    await uploadSubsidiaryCsv(undefined, form(file()));
    const before = JSON.stringify(holder.db!.tables.subsidiary_loan_summary);
    const again = await uploadSubsidiaryCsv(undefined, form(file()));
    expect(again?.report).toMatchObject({ added: 0, updated: 0, unchanged: 2 });
    expect(JSON.stringify(holder.db!.tables.subsidiary_loan_summary)).toBe(before);
  });

  it("angka yang sama dengan penulisan berbeda dianggap tidak berubah", async () => {
    holder.db = createFakeDb({ subsidiary_loan_summary: [existing({ plafond_amount: "25000000.0000", outstanding_amount: "8000000.0000" })] });
    const r = await uploadSubsidiaryCsv(undefined, form(csvFile("PT Tuah Turangga Agung,PT ABB,USD,25000000,8000000,2027-03-31")));
    expect(r?.report).toMatchObject({ added: 0, updated: 0, unchanged: 1 });
  });

  it("judul kolom yang salah menghentikan berkas tanpa menyimpan apa pun", async () => {
    const bad = new File(["pemberi,penerima\nA,B"], "x.csv");
    const r = await uploadSubsidiaryCsv(undefined, form(bad));
    expect(r?.error).toMatch(/mata_uang/);
    expect(stored()).toEqual([]);
  });

  it("menolak tanpa berkas, berkas terlalu besar, dan berkas yang bukan UTF-8", async () => {
    expect((await uploadSubsidiaryCsv(undefined, form()))?.error).toMatch(/Pilih berkas/);
    const big = new File(["x".repeat(1_000_001)], "besar.csv");
    expect((await uploadSubsidiaryCsv(undefined, form(big)))?.error).toMatch(/lebih dari/);
    const latin1 = new File([new Uint8Array([0x70, 0xe9, 0x6d, 0x62])], "latin1.csv");
    expect((await uploadSubsidiaryCsv(undefined, form(latin1)))?.error).toMatch(/UTF-8/);
    expect(stored()).toEqual([]);
  });

  it("kegagalan menulis satu baris dilaporkan sebagai ditolak, bukan tersimpan, dan baris lain tetap tersimpan", async () => {
    holder.db!.failNext("subsidiary_loan_summary", "insert", "koneksi putus");
    const r = await uploadSubsidiaryCsv(undefined, form(csvFile("PT A,PT B,IDR,1000,100,2027-01-01", "PT C,PT D,IDR,2000,0,2027-01-01")));
    expect(r?.report).toMatchObject({ added: 1 });
    expect(r?.report?.rejected).toEqual([{ line: 2, reasons: ["koneksi putus"] }]);
    expect(stored().map((x) => x.lender)).toEqual(["PT C"]);
  });

  it("konflik kunci saat menulis dilaporkan sebagai baris yang dibuat pengguna lain", async () => {
    holder.db!.failNext("subsidiary_loan_summary", "insert", "duplicate key ux_subsidiary_key");
    const r = await uploadSubsidiaryCsv(undefined, form(csvFile("PT A,PT B,IDR,1000,100,2027-01-01")));
    expect(r?.report?.rejected[0].reasons[0]).toMatch(/dibuat pengguna lain/);
  });

  it("menolak pengguna tanpa izin menulis", async () => {
    access.denied = true;
    await expect(uploadSubsidiaryCsv(undefined, form(csvFile("PT A,PT B,IDR,1000,100,2027-01-01")))).rejects.toThrow(/izin "facility.write"/);
    await expect(saveSubsidiaryLoan(undefined, manual())).rejects.toThrow(/izin "facility.write"/);
    expect(stored()).toEqual([]);
  });

  it("nama yang diawali rumus ditolak dan tidak disimpan", async () => {
    const r = await uploadSubsidiaryCsv(undefined, form(csvFile("=HYPERLINK(1),PT B,IDR,1000,100,2027-01-01")));
    expect(r?.report?.rejected[0].reasons.join(" ")).toMatch(/diawali/);
    expect(stored()).toEqual([]);
  });
});

describe("AC-3 simpan manual", () => {
  it("menambah lalu memperbarui baris yang sama", async () => {
    expect((await saveSubsidiaryLoan(undefined, manual()))?.ok).toBe("Baris ditambahkan.");
    expect((await saveSubsidiaryLoan(undefined, manual({ pemberi: "pt tuah turangga agung", outstanding: "9000000" })))?.ok).toBe("Baris diperbarui.");
    expect((await saveSubsidiaryLoan(undefined, manual({ outstanding: "9000000" })))?.ok).toBe("Tidak ada perubahan.");
    expect(stored()).toEqual([{ lender: "PT Tuah Turangga Agung", borrower: "PT ABB", ccy: "USD", plafond: "25000000", outstanding: "9000000", maturity: "2027-03-31" }]);
  });

  it.each([
    ["outstanding melebihi plafon", { outstanding: "26000000" }, /melebihi plafon/],
    ["plafon dengan koma", { plafon: "25,000,000" }, /Plafon/],
    ["tanggal mustahil", { jatuh_tempo: "2027-02-30" }, /tanggal/i],
    ["mata uang lain", { mata_uang: "EUR" }, /Mata uang/],
    ["pemberi kosong", { pemberi: " " }, /Pemberi wajib/],
  ])("menolak isian dengan %s", async (_label, over, reason) => {
    const r = await saveSubsidiaryLoan(undefined, manual(over));
    expect(r?.error).toMatch(reason);
    expect(stored()).toEqual([]);
  });
});

describe("AC-5 pemuatan", () => {
  it("memuat lebih dari 1000 baris tanpa terpotong, berurutan menurut kunci", async () => {
    const rows = Array.from({ length: 1200 }, (_, i) => existing({ id: `r${i}`, lender_name: `PT ${String(i).padStart(4, "0")}`, lender_key: `pt ${String(i).padStart(4, "0")}`, borrower_key: "pt abb" }));
    holder.db = createFakeDb({ subsidiary_loan_summary: rows });
    const loaded = await loadSubsidiaryRows();
    expect(loaded).toHaveLength(1200);
    expect(loaded[0].lender_key).toBe("pt 0000");
    expect(loaded[1199].lender_key).toBe("pt 1199");
  });

  it("tabel kosong memberi daftar kosong, dan nama pengguna dimuat per 100 id", async () => {
    expect(await loadSubsidiaryRows()).toEqual([]);
    const users = Array.from({ length: 150 }, (_, i) => ({ id: `u${i}`, full_name: `Nama ${i}` }));
    holder.db = createFakeDb({ app_user: users });
    const names = await loadUserNames([...users.map((u) => u.id), null, "u1"]);
    expect(names.size).toBe(150);
    expect(names.get("u149")).toBe("Nama 149");
  });
});
