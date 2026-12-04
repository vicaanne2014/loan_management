import { beforeEach, describe, expect, it, vi } from "vitest";
import ExcelJS from "exceljs";
import { createFakeDb } from "@/lib/testing/fake-supabase";
import { holder } from "@/lib/testing/mocks";
import { importRates } from "@/app/(app)/master/actions";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", async () => (await import("@/lib/testing/mocks")).supabaseMock);
vi.mock("@/lib/session", async () => (await import("@/lib/testing/mocks")).sessionMock);
vi.mock("next/navigation", async () => (await import("@/lib/testing/mocks")).navigationMock);
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/jobs", () => ({ runJob: async () => "" }));

async function form(unit: string | null, rows: (string | number | null)[][]) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("TERM_SOFR");
  ws.addRow(["Tanggal", "1M", "3M", "6M", "1Y"]);
  rows.forEach((r) => ws.addRow(r));
  const fd = new FormData();
  fd.set("benchmark_type", "TERM_SOFR");
  if (unit) fd.set("unit", unit);
  fd.set("file", new File([new Uint8Array(await wb.xlsx.writeBuffer())], "rate.xlsx"));
  return fd;
}

const stored = () => holder.db!.tables.reference_rate ?? [];

describe("AC-1 impor rate memakai satuan pilihan pengguna", () => {
  beforeEach(() => {
    holder.db = createFakeDb({ reference_rate: [] });
  });

  it("membagi 100 untuk nilai di bawah 0,5 persen", async () => {
    const res = await importRates(undefined, await form("PERCENT", [["2020-06-04", 0.48725, 0.31763, null, 1.5]]));
    expect(res?.error).toBeUndefined();
    expect(stored()[0]).toMatchObject({ tenor_1m: "0.0048725", tenor_3m: "0.0031763", tenor_1y: "0.015" });
  });

  it("tidak membagi berkas desimal", async () => {
    await importRates(undefined, await form("DECIMAL", [["2020-06-04", 0.0048725, 0.0031763, null, null]]));
    expect(stored()[0]).toMatchObject({ tenor_1m: "0.0048725", tenor_3m: "0.0031763" });
  });

  it("menyimpan tenor kosong sebagai NULL, bukan nol", async () => {
    await importRates(undefined, await form("PERCENT", [["2020-06-04", 0.4, null, null, null]]));
    expect(stored()[0]).toMatchObject({ tenor_3m: null, tenor_6m: null, tenor_1y: null });
  });

  it("menolak impor tanpa satuan", async () => {
    const res = await importRates(undefined, await form(null, [["2020-06-04", 0.4, 0.3, null, null]]));
    expect(res?.error).toMatch(/satuan/i);
    expect(stored()).toHaveLength(0);
  });

  it("menolak berkas persen yang diberi label desimal", async () => {
    const res = await importRates(undefined, await form("DECIMAL", [["2020-06-04", 5.33, 5.3, null, null]]));
    expect(res?.error).toMatch(/persen/i);
    expect(stored()).toHaveLength(0);
  });
});
