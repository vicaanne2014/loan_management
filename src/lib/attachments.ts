import "server-only";
import { db } from "@/lib/supabase/server";
import { getConfig } from "@/lib/data/config";
import { assertSaved } from "@/lib/undo";
import { isDraftDocumentEntity } from "@/lib/document-rules";

const SIGNATURES: { mime: string; ext: string[]; test: (b: Uint8Array) => boolean }[] = [
  { mime: "application/pdf", ext: ["pdf"], test: (b) => b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46 },
  { mime: "image/png", ext: ["png"], test: (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47 },
  { mime: "image/jpeg", ext: ["jpg", "jpeg"], test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  {
    mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", ext: ["docx"],
    test: (b) => b[0] === 0x50 && b[1] === 0x4b,
  },
  {
    mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ext: ["xlsx"],
    test: (b) => b[0] === 0x50 && b[1] === 0x4b,
  },
];

/**
 * Validasi & simpan lampiran: ukuran ≤ MAX_ATTACHMENT_SIZE_MB, tipe dicek dari MAGIC BYTES
 * (bukan hanya ekstensi). Pemindaian virus: titik integrasi untuk layanan AV korporat.
 */
export async function storeAttachment(opts: {
  file: File; entityType: string; entityId: string; category: string; userId: string; draftDocument?: boolean;
}): Promise<{ id: string; file_name: string; file_size: number; storage_path: string }> {
  const { file } = opts;
  if (isDraftDocumentEntity(opts.entityType) !== Boolean(opts.draftDocument)) throw new Error("Lampiran fasilitas bank hanya bisa diunggah dari halaman fasilitasnya.");
  if (!file || file.size === 0) throw new Error("Pilih berkas untuk diunggah.");
  const maxMb = Number(await getConfig("MAX_ATTACHMENT_SIZE_MB"));
  if (file.size > maxMb * 1024 * 1024) throw new Error(`Ukuran ${(file.size / 1048576).toFixed(1)} MB melebihi batas ${maxMb} MB.`);
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  const sig = SIGNATURES.find((s) => s.ext.includes(ext));
  if (!sig) throw new Error("Tipe berkas tidak didukung. Gunakan PDF, DOCX, XLSX, PNG, atau JPG.");
  if (!sig.test(head)) throw new Error(`Isi berkas ${file.name} tidak sesuai ekstensinya (pemeriksaan magic bytes). Berkas ditolak.`);

  const path = `${opts.entityType.toLowerCase()}/${opts.entityId}/${crypto.randomUUID()}-${file.name.replace(/[^\w.\- ]+/g, "_")}`;
  const { error: upErr } = await db().storage.from("documents").upload(path, file, { contentType: sig.mime, upsert: false });
  if (upErr) throw new Error(`Gagal menyimpan berkas: ${upErr.message}. Pastikan bucket "documents" sudah dibuat (migrasi 0002).`);

  const { data, error } = await db().from("attachment").insert({
    entity_type: opts.entityType, entity_id: opts.entityId, category: opts.category, file_name: file.name,
    file_size: file.size, mime_type: sig.mime, storage_path: path, uploaded_by: opts.userId,
    ...(opts.draftDocument ? { is_deleted: true, is_locked: true } : {}),
  }).select("id, file_name, file_size").single();
  if (error) {
    await db().storage.from("documents").remove([path]);
    throw new Error(error.message);
  }
  return { ...data, storage_path: path };
}

export async function discardAttachment(a: { id: string; storage_path: string }) {
  assertSaved(await db().from("attachment").delete().eq("id", a.id));
  assertSaved(await db().storage.from("documents").remove([a.storage_path]));
}

export async function listAttachments(entityIds: string[]) {
  if (!entityIds.length) return [];
  const { data } = await db().from("attachment").select("*").in("entity_id", entityIds).eq("is_deleted", false).order("uploaded_at");
  return data ?? [];
}
