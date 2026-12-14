import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ExcelJS from "exceljs";
import { renderToStaticMarkup } from "react-dom/server";
import { createFakeDb } from "@/lib/testing/fake-supabase";
import { holder } from "@/lib/testing/mocks";
import { menuFor, ROLES, type Role } from "@/lib/rbac";
import { REPORTS } from "@/lib/reports";
import { importRates, previewPartyUpload, saveRate, setPartyActive } from "@/app/(app)/master/actions";
import { createAmendment, createFacility } from "@/app/(app)/intercompany/actions";
import PartyDetail from "@/app/(app)/master/related-parties/[id]/page";
import { MasterList } from "@/components/master-list";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", async () => (await import("@/lib/testing/mocks")).supabaseMock);
vi.mock("@/lib/session", async () => {
  const { sessionMock } = await import("@/lib/testing/mocks");
  return { ...sessionMock, pageGuard: sessionMock.requirePermission, hasPerm: () => true };
});
vi.mock("@/components/audit-timeline", () => ({ AuditTimeline: () => null }));
vi.mock("next/navigation", async () => ({
  ...(await import("@/lib/testing/mocks")).navigationMock,
  useRouter: () => ({}), usePathname: () => "/", useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/jobs", () => ({ runJob: async () => "" }));
const facility = vi.hoisted(() => ({ value: null as null | Record<string, unknown> }));
vi.mock("@/lib/data/txn", () => ({ getFacility: async () => facility.value }));

const source = (path: string) => readFileSync(join("src", path), "utf8");

function sources(dir = "src"): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === "__tests__" ? [] : sources(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

const linesWith = (pattern: RegExp) =>
  sources().flatMap((f) => readFileSync(f, "utf8").split("\n").filter((l) => pattern.test(l)).map((l) => `${f}: ${l.trim()}`));

const hrefs = (role: Role) => menuFor(role).flatMap((g) => (g.href ? [g.href] : g.items!.map((i) => i.href)));
const group = (role: Role, key: string) => menuFor(role).find((g) => g.key === key)?.items?.map((i) => i.label) ?? [];

const EVERYONE = [
  "/dashboard", "/master/related-parties", "/master/reference-rates", "/intercompany/facilities",
  "/bank-loans/cash", "/bank-loans/noncash-agreements", "/bank-loans/banks", "/leasing", "/leasing/lessors",
  "/leasing/agreements", "/accrual",
];
const SHARED = ["/master/configuration", "/intercompany/subsidiary-loans"];
const BEFORE: Record<Role, string[]> = {
  TREASURY_ADMIN: [...EVERYONE, ...SHARED],
  TREASURY_MANAGER: [...EVERYONE, ...SHARED],
  PIC_INVOICE: [...EVERYONE],
  AUDITOR: [...EVERYONE, ...SHARED],
  SYSTEM_ADMIN: [...EVERYONE, ...SHARED],
};

describe("AC-1 master pindah ke Master Data", () => {
  it.each(ROLES)("%s melihat Bank List dan lembaga leasing hanya di Master Data, tanpa perubahan akses", (role) => {
    expect(group(role, "master")).toEqual(expect.arrayContaining(["Bank List", "Master Lembaga Leasing"]));
    expect(group(role, "bank")).not.toEqual(expect.arrayContaining(["Bank List"]));
    expect(group(role, "leasing")).toEqual(["Fasilitas", "Master Agreement"]);
    expect([...hrefs(role)].sort()).toEqual([...BEFORE[role]].sort());
  });

  it("halaman bank berjudul Bank List di bawah Master Data", () => {
    const page = source("app/(app)/bank-loans/banks/page.tsx");
    expect(page).toContain('title="Bank List"');
    expect(page).toContain('crumb="Master Data"');
    expect(linesWith(/Master Bank/)).toEqual([]);
  });
});

describe("menu Monitoring dan Administrasi dihapus", () => {
  it.each(ROLES)("%s tidak melihat grup maupun halaman itu di menu", (role) => {
    expect(menuFor(role).map((g) => g.key)).not.toContain("monitoring");
    expect(menuFor(role).map((g) => g.key)).not.toContain("admin");
    expect(hrefs(role).filter((h) => h.startsWith("/monitoring") || h.startsWith("/admin"))).toEqual([]);
  });
});

describe("AC-1 dialog tambah di Bank List", () => {
  it("berjudul Tambah Bank, bukan Tambah Bank List", async () => {
    holder.db = createFakeDb({ bank: [] });
    const html = renderToStaticMarkup(await MasterList({ table: "bank", title: "Bank List", crumb: "Master Data", canWrite: true, usedBy: "Bank Loan" }));
    expect(html).toContain(">Tambah Bank</h2>");
  });
});

describe("AC-2 menu laporan disembunyikan", () => {
  it.each(ROLES)("%s tidak melihat grup Laporan", (role) => {
    expect(menuFor(role).map((g) => g.key)).not.toContain("reports");
  });

  it("layout tidak membangun grup laporan dan tidak punya ikon Laporan", () => {
    expect(source("app/(app)/layout.tsx")).not.toMatch(/REPORTS|\/reports|Laporan/);
  });

  it("halaman laporan dan unduhan kertas kerja tetap ada", () => {
    expect(REPORTS.length).toBeGreaterThan(0);
    expect(source("app/(app)/reports/[reportId]/page.tsx")).toContain("@/lib/reports");
    expect(source("app/(app)/intercompany/facilities/[id]/page.tsx")).toContain("/api/export/working-paper/");
  });
});

async function upload(header: string) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Data");
  ws.addRow([header, "Segmen", "Tipe"]);
  ws.addRow(["0000100001", "COAL_TRADER", "SUBSIDIARY"]);
  const fd = new FormData();
  fd.set("file", new File([new Uint8Array(await wb.xlsx.writeBuffer())], "party.xlsx"));
  return previewPartyUpload(undefined, fd);
}

describe("AC-3 label BP Number", () => {
  beforeEach(() => {
    holder.db = createFakeDb({ related_party: [{ id: "p1", sap_party_number: "0000100001", party_name: "PT A", is_deleted: false }] });
  });

  it.each(["BP Number", "Nomor SAP"])("menerima berkas berjudul kolom %s", async (header) => {
    const res = await upload(header);
    expect(res?.error).toBeUndefined();
    expect(res?.rows?.[0]).toMatchObject({ sap: "0000100001", name: "PT A", status: "valid" });
  });

  it("menolak berkas tanpa kedua judul kolom", async () => {
    const res = await upload("Nomor");
    expect(res?.error).toMatch(/BP Number/);
    expect(res?.rows).toBeUndefined();
  });

  it("tidak menyisakan label lama selain alias unggahan", () => {
    const hits = linesWith(/nomor sap|nomor related party/i).filter((l) => !l.includes("LEGACY_BP_HEADER ="));
    expect(hits).toEqual([]);
  });
});

describe("AC-3 berkas hanya berisi judul kolom", () => {
  it("ditolak bila tidak ada kolom BP Number maupun Nomor SAP", async () => {
    holder.db = createFakeDb({ related_party: [] });
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet("Data").addRow(["Nomor", "Segmen", "Tipe"]);
    const fd = new FormData();
    fd.set("file", new File([new Uint8Array(await wb.xlsx.writeBuffer())], "party.xlsx"));
    const res = await previewPartyUpload(undefined, fd);
    expect(res?.error).toMatch(/BP Number/);
    expect(res?.rows).toBeUndefined();
  });
});

describe("AC-4 detail related party tanpa daftar fasilitas", () => {
  it("halaman tidak menampilkan kartu Fasilitas", () => {
    expect(source("app/(app)/master/related-parties/[id]/page.tsx")).not.toContain('title="Fasilitas"');
  });

  it("halaman yang dirender tidak memuat fasilitas milik related party", async () => {
    holder.db = createFakeDb({
      related_party: [{ id: "p1", party_name: "PT A", sap_party_number: "0000100001", is_active: true, is_deleted: false, pic_emails: [] }],
      v_facility_position: [{ id: "f1", related_party_id: "p1", agreement_number: "AG-RAHASIA", facility_type: "REVOLVING", currency_code: "USD", plafond_amount: "1000", outstanding_amount: "10", status: "ACTIVE" }],
    });
    const html = renderToStaticMarkup(await PartyDetail({ params: Promise.resolve({ id: "p1" }) }));
    expect(html).toContain("PT A");
    expect(html).toContain("masih memiliki fasilitas aktif/draft");
    expect(html).not.toContain("AG-RAHASIA");
    expect(html).not.toContain("/intercompany/facilities/");
  });

  it("penonaktifan tetap ditolak bila ada fasilitas aktif", async () => {
    holder.db = createFakeDb({
      related_party: [{ id: "p1", is_active: true }],
      loan_facility: [{ id: "f1", related_party_id: "p1", is_deleted: false, status: "ACTIVE" }],
    });
    const fd = new FormData();
    fd.set("id", "p1");
    fd.set("active", "0");
    await expect(setPartyActive(fd)).rejects.toThrow(/err=Tidak\+dapat\+dinonaktifkan/);
    expect(holder.db!.tables.related_party[0].is_active).toBe(true);
  });
});

describe("AC-5 LIBOR tidak dipakai untuk data baru", () => {
  beforeEach(() => {
    holder.db = createFakeDb({ reference_rate: [], facility_amendment: [] });
    facility.value = { id: "f1", status: "ACTIVE", start_date: "2020-01-01", benchmark_type: "TERM_SOFR", current_amendment_no: 0 };
  });

  it("menolak tambah rate LIBOR", async () => {
    const fd = new FormData();
    fd.set("benchmark_type", "LIBOR");
    fd.set("rate_based_date", "2026-01-05");
    fd.set("tenor_1m", "0.05");
    await expect(saveRate(fd)).rejects.toThrow(/err=Pilih\+benchmark/);
    expect(holder.db!.tables.reference_rate).toHaveLength(0);
  });

  it("menolak impor rate LIBOR", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Data");
    ws.addRow(["Tanggal", "1M"]);
    ws.addRow(["2026-01-05", 5]);
    const fd = new FormData();
    fd.set("benchmark_type", "LIBOR");
    fd.set("unit", "PERCENT");
    fd.set("file", new File([new Uint8Array(await wb.xlsx.writeBuffer())], "rate.xlsx"));
    expect((await importRates(undefined, fd))?.error).toMatch(/benchmark/i);
    expect(holder.db!.tables.reference_rate).toHaveLength(0);
  });

  it("menolak amandemen benchmark ke LIBOR", async () => {
    const fd = new FormData();
    fd.set("facilityId", "f1");
    fd.set("amendment_type", "BENCHMARK");
    fd.set("amendment_date", "2026-01-05");
    fd.set("new_benchmark", "LIBOR");
    expect((await createAmendment(undefined, fd))?.error).toMatch(/benchmark/i);
    expect(holder.db!.tables.facility_amendment).toHaveLength(0);
  });

  it("menolak fasilitas baru berbenchmark LIBOR", async () => {
    const fd = new FormData();
    const values = {
      agreement_number: "AG-9", related_party_id: "p1", facility_type: "REVOLVING", currency_code: "USD", plafond_amount: "1000",
      start_date: "2026-01-01", end_date: "2027-01-01", benchmark_type: "LIBOR", margin_pct: "1.5",
      draftKey: "k1", borrowing_ok: "on", boc_ok: "on", policy_ack: "on",
    };
    holder.db = createFakeDb({
      attachment: ["BORROWING_APPROVAL", "BOC_APPROVAL"].map((category) => ({ id: category, entity_type: "STAGING", entity_id: "k1", category, is_deleted: false })),
    });
    Object.entries(values).forEach(([k, v]) => fd.set(k, v));
    expect((await createFacility(undefined, fd))?.error).toMatch(/LIBOR/);
    expect(holder.db!.tables.loan_facility ?? []).toHaveLength(0);
  });

  it("tidak menawarkan LIBOR di form, tetapi tetap bisa menyaring data lama", () => {
    expect(source("app/(app)/intercompany/facilities/[id]/amendments/new/amendment-form.tsx")).not.toContain("LIBOR");
    expect(source("app/(app)/master/reference-rates/import-dialog.tsx")).not.toContain("LIBOR");
    const page = source("app/(app)/master/reference-rates/page.tsx");
    expect(page).not.toContain('<option value="LIBOR">');
    expect(page).toContain('{ value: "LIBOR", label: "LIBOR" }');
  });
});

describe("AC-6 Bank Loan Cash", () => {
  it("menu memakai Fasilitas Cash dan nama laporan memakai Bank Loan Cash", () => {
    expect(group("TREASURY_ADMIN", "bank")).toContain("Fasilitas Cash");
    expect(REPORTS.find((r) => r.id === "RPT-09")!.name).toBe("Summary Bank Loan Cash");
  });

  it("tidak menyisakan kata Tunai pada nama produk", () => {
    expect(linesWith(/bank loan tunai|label: "Tunai"|label: "Bank Loan Tunai"/i)).toEqual([]);
  });
});
