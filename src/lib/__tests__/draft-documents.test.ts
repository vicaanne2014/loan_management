import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeDb } from "@/lib/testing/fake-supabase";
import { configRows, holder } from "@/lib/testing/mocks";
import { confirmCashFacility, removeCashDocument, uploadCashDocument } from "@/app/(app)/bank-loans/cash/actions";
import { confirmNonCashAgreement, removeNonCashDocument, uploadNonCashDocument } from "@/app/(app)/bank-loans/noncash-agreements/actions";
import { deleteAttachment, uploadDocument } from "@/app/(app)/intercompany/actions";
import { listDocuments } from "@/lib/draft-documents";
import type { DocumentEntity } from "@/lib/document-rules";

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
const draftRow = (id: string) => ({
  id, bank_id: "b1", agreement_number: `N-${id}`, status: "DRAFT", borrowing_approval_ok: false, boc_approval_ok: false, is_deleted: false,
  updated_at: SEEN, end_date: "2027-01-01", start_date: "2026-01-01", plafond_amount: "1000.0000", currency_code: "IDR", facility_type: "REVOLVING",
});

const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37];
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPG = [0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0];
const file = (name = "persetujuan.pdf", bytes: number[] = PDF, size = bytes.length) => {
  const content = new Uint8Array(size);
  content.set(bytes);
  return new File([content], name);
};

const form = (values: Record<string, string | File>) => {
  const fd = new FormData();
  Object.entries(values).forEach(([k, v]) => fd.set(k, v));
  return fd;
};
async function outcome(run: Promise<unknown>) {
  try {
    await run;
    return { ok: null, err: null };
  } catch (e) {
    const m = /^REDIRECT (.+)$/.exec(e instanceof Error ? e.message : "");
    if (!m) throw e;
    const u = new URL(m[1], "http://x");
    return { ok: u.searchParams.get("ok"), err: u.searchParams.get("err") };
  }
}

const cases = [
  { name: "bank cash", table: "bank_cash_facility", entity: "BANK_CASH_FACILITY" as DocumentEntity, upload: uploadCashDocument, remove: removeCashDocument, confirm: confirmCashFacility },
  { name: "non-cash", table: "bank_noncash_agreement", entity: "BANK_NONCASH_AGREEMENT" as DocumentEntity, upload: uploadNonCashDocument, remove: removeNonCashDocument, confirm: confirmNonCashAgreement },
];

beforeEach(() => {
  access.denied = false;
});

describe.each(cases)("lampiran draf $name", (c) => {
  beforeEach(() => {
    holder.db = createFakeDb({
      system_configuration: configRows,
      [c.table]: [draftRow("d1"), draftRow("d2")],
      attachment: [{ id: "lain", entity_type: "BANK_NONCASH", entity_id: "d1", category: "BOC_APPROVAL", file_name: "modul-lama.pdf", is_deleted: false }],
    });
  });

  const facility = (n = 0) => holder.db!.tables[c.table][n];
  const attachments = () => holder.db!.tables.attachment.filter((a) => a.entity_type === c.entity);
  const upload = (category: string, doc: File | string = file(), id = "d1") => outcome(c.upload(form({ id, category, file: doc })));
  const remove = (documentId: string, id = "d1") => outcome(c.remove(form({ id, document_id: documentId })));
  const confirm = (seen = String(facility().updated_at)) => outcome(c.confirm(form({ id: "d1", seen, borrowing_ok: "on", boc_ok: "on" })));
  const nothingStored = () => {
    expect(attachments()).toHaveLength(0);
    expect(holder.db!.files.size).toBe(0);
  };

  const during = (table: string, run: () => Promise<unknown>) => {
    const real = holder.db!.from;
    let done = false;
    holder.db!.from = (name: string) => {
      const query = real(name);
      if (name !== table) return query;
      const update = query.update;
      query.update = (patch) => {
        const next = update(patch);
        if (done) return next;
        done = true;
        const then = next.then;
        next.then = (ok, bad) => run().then(() => then(ok, bad), bad);
        return next;
      };
      return query;
    };
  };
  const live = async () => (await listDocuments(c.entity, "d1")).map((d) => d.category).sort();

  describe("AC-3 bersamaan", () => {
    it("konfirmasi di tengah unggahan belum menghitung dokumen yang sedang diunggah", async () => {
      await upload("BORROWING_APPROVAL");
      let inside: { err: string | null } | undefined;
      during(c.table, async () => (inside = await confirm()));
      expect((await upload("BOC_APPROVAL")).err).toBeNull();
      expect(inside?.err).toMatch(/BOC Approval/);
      expect(facility().status).toBe("DRAFT");
      expect(await live()).toEqual(["BOC_APPROVAL", "BORROWING_APPROVAL"]);
    });

    it("unggahan yang kalah oleh konfirmasi tidak menambah dokumen", async () => {
      await upload("BORROWING_APPROVAL");
      await upload("BOC_APPROVAL");
      during(c.table, () => confirm());
      expect((await upload("AGREEMENT")).err).toMatch(/diubah atau diproses pengguna lain/);
      expect(facility().status).toBe("ACTIVE");
      expect(await live()).toEqual(["BOC_APPROVAL", "BORROWING_APPROVAL"]);
      expect(attachments()).toHaveLength(2);
      expect(holder.db!.files.size).toBe(2);
    });

    it("konfirmasi di tengah penghapusan tidak menghitung dokumen yang sedang dihapus", async () => {
      await upload("BORROWING_APPROVAL");
      await upload("BOC_APPROVAL");
      let inside: { err: string | null } | undefined;
      during(c.table, async () => (inside = await confirm()));
      expect((await remove(String(attachments()[1].id))).err).toBeNull();
      expect(inside?.err).toMatch(/BOC Approval/);
      expect(facility().status).toBe("DRAFT");
    });

    it("penghapusan yang kalah oleh konfirmasi dibatalkan", async () => {
      await upload("BORROWING_APPROVAL");
      await upload("BOC_APPROVAL");
      during("attachment", () => confirm());
      expect((await remove(String(attachments()[1].id))).err).toMatch(/diubah atau diproses pengguna lain/);
      expect(facility().status).toBe("ACTIVE");
      expect(await live()).toEqual(["BOC_APPROVAL", "BORROWING_APPROVAL"]);
    });
  });

  describe("AC-2 aksi lampiran modul lama", () => {
    it("tidak bisa menambah dokumen fasilitas bank", async () => {
      facility().status = "ACTIVE";
      const res = await outcome(uploadDocument(form({ entityType: c.entity, entityId: "d1", category: "BOC_APPROVAL", back: "/x", file: file() })));
      expect(res.err).toMatch(/hanya bisa diunggah dari halaman fasilitasnya/);
      nothingStored();
    });

    it("tidak bisa menghapus dokumen fasilitas bank, baik draf maupun aktif", async () => {
      await upload("BOC_APPROVAL");
      for (const status of ["DRAFT", "ACTIVE"]) {
        facility().status = status;
        const res = await outcome(deleteAttachment(form({ id: String(attachments()[0].id), back: "/x" })));
        expect(res.err).toMatch(/terkunci/);
      }
      expect(attachments()[0].is_deleted).toBe(false);
    });
  });

  describe("AC-1 unggah", () => {
    it.each([
      ["BORROWING_APPROVAL", "a.pdf", PDF],
      ["BOC_APPROVAL", "b.png", PNG],
      ["AGREEMENT", "c.JPG", JPG],
    ])("menyimpan %s dan menandai draf berubah", async (category, name, bytes) => {
      const res = await upload(category, file(name, bytes));
      expect(res.ok).toBe(`Lampiran ${name} diunggah.`);
      expect(attachments()[0]).toMatchObject({ entity_id: "d1", category, file_name: name, uploaded_by: "u1" });
      expect(holder.db!.files.size).toBe(1);
      expect(facility().updated_at).not.toBe(SEEN);
      expect(facility().updated_by).toBe("u1");
      expect((await listDocuments(c.entity, "d1")).map((d) => d.file_name)).toEqual([name]);
    });

    it.each([
      ["docx", "BOC_APPROVAL", file("a.docx", [0x50, 0x4b]), /PDF, PNG, atau JPG/],
      ["teks berekstensi pdf", "BOC_APPROVAL", file("a.pdf", [0x48, 0x61, 0x6c, 0x6f]), /tidak sesuai ekstensinya/],
      ["lebih dari 10 MB", "BOC_APPROVAL", file("a.pdf", PDF, 10 * 1024 * 1024 + 1), /melebihi batas 10 MB/],
      ["berkas kosong", "BOC_APPROVAL", new File([], "a.pdf"), /Pilih berkas/],
      ["bukan berkas", "BOC_APPROVAL", "a.pdf", /Pilih berkas/],
      ["jenis tidak dikenal", "SUPPORTING", file(), /Pilih jenis dokumen/],
      ["jenis nama bawaan objek", "toString", file(), /Pilih jenis dokumen/],
    ])("menolak %s tanpa menyimpan apa pun", async (_label, category, doc, message) => {
      expect((await upload(category, doc)).err).toMatch(message);
      nothingStored();
      expect(facility().updated_at).toBe(SEEN);
    });

    it("menerima tepat 10 MB", async () => {
      expect((await upload("AGREEMENT", file("a.pdf", PDF, 10 * 1024 * 1024))).err).toBeNull();
    });

    it.each([
      ["sudah dikonfirmasi", { status: "ACTIVE" }, /hanya draf/],
      ["sudah dibuang", { status: "CANCELLED", is_deleted: true }, /tidak ditemukan/],
    ])("menolak fasilitas yang %s", async (_label, change, message) => {
      Object.assign(facility(), change);
      expect((await upload("BOC_APPROVAL")).err).toMatch(message);
      nothingStored();
    });

    it("menolak pengguna tanpa izin tulis", async () => {
      access.denied = true;
      await expect(upload("BOC_APPROVAL")).rejects.toThrow(/facility\.write/);
      nothingStored();
    });

    it("tidak meninggalkan baris atau berkas bila penyimpanan baris gagal", async () => {
      holder.db!.failNext("attachment", "insert", "tabel penuh");
      expect((await upload("BOC_APPROVAL")).err).toBe("tabel penuh");
      nothingStored();
    });

    it("tidak meninggalkan baris atau berkas bila penandaan draf gagal", async () => {
      holder.db!.failNext(c.table, "update", "koneksi putus");
      expect((await upload("BOC_APPROVAL")).err).toBe("koneksi putus");
      nothingStored();
    });
  });

  describe("AC-2 hapus", () => {
    it("menandai terhapus, tidak membuang barisnya, dan menandai draf berubah", async () => {
      await upload("BOC_APPROVAL");
      facility().updated_at = SEEN;
      const res = await remove(String(attachments()[0].id));
      expect(res.ok).toBe("Lampiran persetujuan.pdf dihapus.");
      expect(attachments()[0]).toMatchObject({ is_deleted: true });
      expect(facility().updated_at).not.toBe(SEEN);
      expect(await listDocuments(c.entity, "d1")).toHaveLength(0);
    });

    it("menolak lampiran milik fasilitas lain atau modul lain", async () => {
      await upload("BOC_APPROVAL", file(), "d2");
      expect((await remove(String(attachments()[0].id))).err).toMatch(/tidak ditemukan pada fasilitas ini/);
      expect((await remove("lain")).err).toMatch(/tidak ditemukan pada fasilitas ini/);
      expect(holder.db!.tables.attachment.every((a) => !a.is_deleted)).toBe(true);
    });

    it("menolak fasilitas yang sudah dikonfirmasi dan pengguna tanpa izin", async () => {
      await upload("BOC_APPROVAL");
      const id = String(attachments()[0].id);
      facility().status = "ACTIVE";
      expect((await remove(id)).err).toMatch(/hanya draf/);
      facility().status = "DRAFT";
      access.denied = true;
      await expect(remove(id)).rejects.toThrow(/facility\.write/);
      expect(attachments()[0].is_deleted).toBeFalsy();
    });

    it("tidak menghapus bila draf gagal ditandai berubah", async () => {
      await upload("BOC_APPROVAL");
      holder.db!.failNext(c.table, "update", "koneksi putus");
      expect((await remove(String(attachments()[0].id))).err).toBe("koneksi putus");
      expect(attachments()[0].is_deleted).toBeFalsy();
    });
  });

  describe("AC-3 konfirmasi", () => {
    it.each([
      ["tanpa dokumen", [], "Borrowing Approval, BOC Approval"],
      ["hanya perjanjian", ["AGREEMENT"], "Borrowing Approval, BOC Approval"],
      ["tanpa BOC", ["BORROWING_APPROVAL", "AGREEMENT"], "BOC Approval"],
      ["tanpa Borrowing", ["BOC_APPROVAL"], "Borrowing Approval"],
    ])("ditolak %s dan menyebut yang kurang", async (_label, categories, missing) => {
      for (const category of categories) await upload(category);
      expect((await confirm()).err).toBe(`Unggah dulu dokumen yang belum ada: ${missing}.`);
      expect(facility()).toMatchObject({ status: "DRAFT", borrowing_approval_ok: false });
    });

    it("berhasil dengan dokumen Borrowing dan BOC, tanpa perjanjian", async () => {
      await upload("BORROWING_APPROVAL");
      await upload("BOC_APPROVAL");
      expect((await confirm()).ok).toMatch(/dikonfirmasi/);
      expect(facility()).toMatchObject({ status: "ACTIVE", borrowing_approval_ok: true, boc_approval_ok: true });
    });

    it("tidak menghitung dokumen yang sudah dihapus, dan menolak halaman sebelum penghapusan", async () => {
      await upload("BORROWING_APPROVAL");
      await upload("BOC_APPROVAL");
      const opened = String(facility().updated_at);
      await new Promise((resolve) => setTimeout(resolve, 5));
      await remove(String(attachments()[1].id));
      expect((await confirm(opened)).err).toMatch(/diubah atau diproses pengguna lain/);
      expect((await confirm()).err).toMatch(/BOC Approval/);
      expect(facility().status).toBe("DRAFT");
    });
  });
});
