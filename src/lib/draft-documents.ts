import "server-only";
import { discardAttachment, storeAttachment } from "@/lib/attachments";
import { DOCUMENT_CATEGORIES, REQUIRED_DOCUMENTS, checkDocumentFile, isDocumentCategory, type DocumentEntity } from "@/lib/document-rules";
import { db } from "@/lib/supabase/server";

export type DraftDocument = { id: string; category: string; file_name: string; file_size: number | string; uploaded_at?: string | null };

export async function listDocuments(entity: DocumentEntity, facilityId: string): Promise<DraftDocument[]> {
  const res = await db()
    .from("attachment")
    .select("id, category, file_name, file_size, uploaded_at")
    .eq("entity_type", entity)
    .eq("entity_id", facilityId)
    .eq("is_deleted", false)
    .order("uploaded_at");
  if (res.error) throw new Error(`Gagal memuat lampiran: ${res.error.message}`);
  return (res.data ?? []) as unknown as DraftDocument[];
}

export async function assertDocumentsComplete(entity: DocumentEntity, facilityId: string) {
  const present = new Set((await listDocuments(entity, facilityId)).map((d) => d.category));
  const missing = REQUIRED_DOCUMENTS.filter((c) => !present.has(c)).map((c) => DOCUMENT_CATEGORIES[c]);
  if (missing.length) throw new Error(`Unggah dulu dokumen yang belum ada: ${missing.join(", ")}.`);
}

async function setHidden(documentId: string, hidden: boolean) {
  const res = await db().from("attachment").update({ is_deleted: hidden }).eq("id", documentId);
  if (res.error) throw new Error(res.error.message);
}

export async function addDocument(o: {
  entity: DocumentEntity; facilityId: string; category: string; file: FormDataEntryValue | null; userId: string; touch: () => Promise<void>;
}) {
  if (!isDocumentCategory(o.category)) throw new Error("Pilih jenis dokumen.");
  const file = checkDocumentFile(o.file);
  const saved = await storeAttachment({ file, entityType: o.entity, entityId: o.facilityId, category: o.category, userId: o.userId, draftDocument: true });
  try {
    await o.touch();
    await setHidden(saved.id, false);
  } catch (e) {
    await discardAttachment(saved);
    throw e;
  }
  return saved.file_name;
}

export async function removeDocument(o: { entity: DocumentEntity; facilityId: string; documentId: string; touch: () => Promise<void> }) {
  const found = (await listDocuments(o.entity, o.facilityId)).find((d) => d.id === o.documentId);
  if (!found) throw new Error("Lampiran tidak ditemukan pada fasilitas ini.");
  await setHidden(found.id, true);
  try {
    await o.touch();
  } catch (e) {
    await setHidden(found.id, false);
    throw e;
  }
  return found.file_name;
}
