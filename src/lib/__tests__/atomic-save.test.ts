import { beforeEach, describe, expect, it, vi } from "vitest";
import ExcelJS from "exceljs";
import { createFakeDb } from "@/lib/testing/fake-supabase";
import { configRows, holder } from "@/lib/testing/mocks";
import { createAmendment } from "@/app/(app)/intercompany/actions";
import { createBankLoan } from "@/app/(app)/bank-loans/actions";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", async () => (await import("@/lib/testing/mocks")).supabaseMock);
vi.mock("@/lib/session", async () => (await import("@/lib/testing/mocks")).sessionMock);
vi.mock("next/navigation", async () => (await import("@/lib/testing/mocks")).navigationMock);
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/jobs", () => ({ runJob: async () => "", rolloverTranche: async () => "" }));

const facility = {
  id: "f1", status: "ACTIVE", start_date: "2020-06-30", end_date: "2027-06-30", current_amendment_no: 0,
  plafond_amount: "100000000", outstanding_amount: "0", margin_rate: "0.015", benchmark_type: "TERM_SOFR", currency_code: "USD",
};

const pdf = (name: string) => new File(["%PDF-1.7 isi"], name);
const brokenPdf = (name: string) => new File(["bukan pdf sama sekali"], name);

const rows = (table: string) => holder.db!.tables[table] ?? [];
const live = (table: string) => rows(table).filter((r) => !r.is_deleted);

function amendmentForm(boc: File) {
  const fd = new FormData();
  Object.entries({
    facilityId: "f1", amendment_type: "AMOUNT", amendment_date: "2026-01-01", new_plafond: "120000000",
    borrowing_ok: "on", boc_ok: "on", policy_ack: "on",
  }).forEach(([k, v]) => fd.set(k, v));
  fd.set("file_amendment", pdf("amd.pdf"));
  fd.set("file_borrowing", pdf("borrowing.pdf"));
  fd.set("file_boc", boc);
  return fd;
}

async function scheduleFile(principal: number) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Jadwal");
  ws.addRow(["No", "Jatuh Tempo", "Pokok", "Bunga"]);
  ws.addRow([1, "2027-01-01", principal, 10]);
  return new File([new Uint8Array(await wb.xlsx.writeBuffer())], "jadwal.xlsx");
}

async function loanForm(over: { agreement?: File; principal?: number } = {}) {
  const fd = new FormData();
  Object.entries({
    bank_id: "b1", agreement_number: "BL-1", currency_code: "IDR", limit_amount: "1000", interest_type: "FLOATING",
    start_date: "2026-01-01", end_date: "2028-01-01", boc_ok: "on",
  }).forEach(([k, v]) => fd.set(k, v));
  fd.set("file_boc", pdf("boc.pdf"));
  fd.set("file_agreement", over.agreement ?? pdf("agreement.pdf"));
  fd.set("schedule_file", await scheduleFile(over.principal ?? 1000));
  return fd;
}

function expectNoAmendment() {
  expect(rows("facility_amendment")).toHaveLength(0);
  expect(rows("facility_approval")).toHaveLength(0);
  expect(live("attachment")).toHaveLength(0);
  expect(holder.db!.files.size).toBe(0);
  expect(rows("loan_facility")[0]).toMatchObject({ plafond_amount: "100000000", current_amendment_no: 0 });
}

function expectNoBankLoan() {
  expect(rows("bank_loan")).toHaveLength(0);
  expect(rows("bank_repayment_schedule")).toHaveLength(0);
  expect(live("attachment")).toHaveLength(0);
  expect(holder.db!.files.size).toBe(0);
}

describe("AC-5 simpan yang gagal tidak meninggalkan data", () => {
  beforeEach(() => {
    holder.db = createFakeDb({
      system_configuration: configRows,
      v_facility_position: [facility],
      loan_facility: [{ ...facility }],
    });
  });

  it("amandemen: lampiran gagal tidak meninggalkan baris, dan coba ulang berhasil", async () => {
    const failed = await createAmendment(undefined, amendmentForm(brokenPdf("boc.pdf")));
    expect(failed?.error).toMatch(/tidak sesuai ekstensinya/);
    expectNoAmendment();

    await expect(createAmendment(undefined, amendmentForm(pdf("boc.pdf")))).rejects.toThrow(/REDIRECT/);
    expect(rows("facility_amendment")).toHaveLength(1);
    expect(rows("loan_facility")[0]).toMatchObject({ plafond_amount: "120000000", current_amendment_no: 1 });
  });

  it.each([
    ["facility_approval", "insert"],
    ["loan_facility", "update"],
  ] as const)("amandemen: galat database pada %s membatalkan semuanya", async (table, op) => {
    holder.db!.failNext(table, op, "koneksi putus");
    const failed = await createAmendment(undefined, amendmentForm(pdf("boc.pdf")));
    expect(failed?.error).toMatch(/koneksi putus/);
    expectNoAmendment();
  });

  it("amandemen: kedua catatan approval tersimpan dengan pengakuan kebijakan hanya pada BoC", async () => {
    await expect(createAmendment(undefined, amendmentForm(pdf("boc.pdf")))).rejects.toThrow(/REDIRECT/);
    expect(rows("facility_approval").map((r) => [r.gate_type, r.policy_ack])).toEqual([["BORROWING", false], ["BOC", true]]);
  });

  it("amandemen: pembatalan yang gagal dilaporkan dan pembatalan lain tetap jalan", async () => {
    holder.db!.failNext("loan_facility", "update", "koneksi putus");
    holder.db!.failNext("facility_approval", "delete", "masih putus");
    const failed = await createAmendment(undefined, amendmentForm(pdf("boc.pdf")));
    expect(failed?.error).toMatch(/pembatalan tidak lengkap/i);
    expect(failed?.error).toMatch(/koneksi putus/);
    expect(failed?.error).toMatch(/masih putus/);
    expect(rows("facility_amendment")).toHaveLength(0);
    expect(live("attachment")).toHaveLength(0);
  });

  it("bank loan: lampiran yang gagal dihapus saat pembatalan dilaporkan", async () => {
    holder.db!.failNext("bank_repayment_schedule", "insert", "koneksi putus");
    holder.db!.failNext("attachment", "delete", "hapus lampiran gagal");
    const failed = await createBankLoan(undefined, await loanForm());
    expect(failed?.error).toMatch(/pembatalan tidak lengkap/i);
    expect(failed?.error).toMatch(/hapus lampiran gagal/);
    expect(rows("bank_loan")).toHaveLength(0);
  });

  it("amandemen: menolak tanggal berlaku lebih awal dari amandemen sejenis", async () => {
    holder.db!.tables.facility_amendment = [{ id: "a1", facility_id: "f1", amendment_no: 0, amendment_type: "AMOUNT", effective_from: "2027-01-01" }];
    const failed = await createAmendment(undefined, amendmentForm(pdf("boc.pdf")));
    expect(failed?.error).toMatch(/lebih awal/);
    expect(rows("facility_amendment")).toHaveLength(1);
    expect(rows("loan_facility")[0]).toMatchObject({ plafond_amount: "100000000" });
  });

  it.each([
    ["jenis lain dengan tanggal lebih akhir", "MARGIN_RATE", "2027-01-01"],
    ["jenis sama dengan tanggal yang sama", "AMOUNT", "2026-01-01"],
  ])("amandemen: tetap menerima %s", async (_label, type, effective) => {
    holder.db!.tables.facility_amendment = [{ id: "a1", facility_id: "f1", amendment_no: 0, amendment_type: type, effective_from: effective }];
    await expect(createAmendment(undefined, amendmentForm(pdf("boc.pdf")))).rejects.toThrow(/REDIRECT/);
  });

  it("bank loan: total jadwal melebihi limit tidak menyimpan apa pun, dan coba ulang berhasil", async () => {
    const failed = await createBankLoan(undefined, await loanForm({ principal: 2000 }));
    expect(failed?.error).toMatch(/melebihi limit/);
    expectNoBankLoan();

    await expect(createBankLoan(undefined, await loanForm())).rejects.toThrow(/REDIRECT/);
    expect(rows("bank_loan")).toHaveLength(1);
    expect(rows("bank_repayment_schedule")).toHaveLength(1);
  });

  it("bank loan: lampiran gagal tidak menyimpan apa pun", async () => {
    const failed = await createBankLoan(undefined, await loanForm({ agreement: brokenPdf("agreement.pdf") }));
    expect(failed?.error).toMatch(/tidak sesuai ekstensinya/);
    expectNoBankLoan();
  });

  it("bank loan: galat saat menyimpan jadwal membatalkan semuanya", async () => {
    holder.db!.failNext("bank_repayment_schedule", "insert", "koneksi putus");
    const failed = await createBankLoan(undefined, await loanForm());
    expect(failed?.error).toMatch(/koneksi putus/);
    expectNoBankLoan();
  });
});
