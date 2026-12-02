"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { addDocument, assertDocumentsComplete, removeDocument } from "@/lib/draft-documents";
import { db } from "@/lib/supabase/server";
import { requirePermission } from "@/lib/session";
import { act, errMsg, str, type FormState } from "@/lib/action";
import { today } from "@/lib/today";
import { missingApprovals, parseNonCashInput, type NonCashInput } from "@/lib/noncash-input";
import { loadAgreement } from "./store";

const fields = (fd: FormData): Record<string, string> =>
  Object.fromEntries([...fd.entries()].filter((e): e is [string, string] => typeof e[1] === "string"));

const backTo = (id: string) => `/bank-loans/noncash-agreements/${encodeURIComponent(id)}`;

const CHANGED_DRAFT = "Draf ini diubah atau diproses pengguna lain sejak form dibuka. Muat ulang halaman, periksa, lalu isi lagi.";

const agreementColumns = (input: NonCashInput) => ({
  bank_id: input.bankId, agreement_number: input.agreementNumber, facility_type: input.type, currency_code: input.currency,
  plafond_amount: input.plafond, start_date: input.start, end_date: input.end, borrowing_approval_ok: false,
  boc_approval_ok: false, status: "DRAFT", notes: input.notes,
});

async function assertBank(bankId: string) {
  const bank = await db().from("bank").select("id").eq("id", bankId).eq("is_deleted", false).maybeSingle();
  if (bank.error) throw new Error(bank.error.message);
  if (!bank.data) throw new Error("Bank tidak ditemukan. Pilih bank dari daftar.");
}

const writeDraft = (id: string, updatedAt: string | null | undefined, patch: Record<string, unknown>) => {
  const update = db().from("bank_noncash_agreement").update(patch).eq("id", id).eq("status", "DRAFT");
  return (updatedAt ? update.eq("updated_at", updatedAt) : update.is("updated_at", null)).select("id");
};

const saveError = (message: string, agreement: string) =>
  /duplicate|unique/i.test(message) ? `Nomor perjanjian ${agreement} sudah dipakai.` : message;

export async function createNonCashAgreement(_prev: FormState, fd: FormData): Promise<FormState> {
  const s = await requirePermission("facility.write");
  let id: string;
  try {
    const input = parseNonCashInput(fields(fd), today());
    await assertBank(input.bankId);

    const res = await db()
      .from("bank_noncash_agreement")
      .insert({ ...agreementColumns(input), created_by: s.user.id })
      .select("id")
      .single();
    if (res.error) throw new Error(saveError(res.error.message, input.agreementNumber));
    id = (res.data as { id: string }).id;
  } catch (e) {
    return { error: errMsg(e) };
  }
  revalidatePath("/", "layout");
  redirect(`${backTo(id)}?ok=${encodeURIComponent("Fasilitas non-cash tersimpan.")}`);
}

export async function confirmNonCashAgreement(fd: FormData) {
  const s = await requirePermission("facility.write");
  const id = str(fd, "id");
  await act(backTo(id), async () => {
    const row = await loadAgreement(id);
    if (!row) throw new Error("Fasilitas tidak ditemukan.");
    if (row.status !== "DRAFT") throw new Error(`Fasilitas berstatus ${row.status}, bukan DRAFT.`);
    if (str(fd, "seen") !== (row.updated_at ?? "")) throw new Error(CHANGED_DRAFT);
    if (row.end_date < today()) throw new Error(`Tanggal akhir ${row.end_date} sudah lewat. Fasilitas yang sudah berakhir tidak dapat diaktifkan.`);
    const missing = missingApprovals(fields(fd));
    if (missing.length) {
      throw new Error(`Fasilitas hanya bisa dikonfirmasi bila Borrowing Approval dan BOC Approval sudah dicentang. Belum dicentang: ${missing.join(", ")}.`);
    }
    await assertDocumentsComplete("BANK_NONCASH_AGREEMENT", id);
    const res = await writeDraft(id, row.updated_at, { status: "ACTIVE", borrowing_approval_ok: true, boc_approval_ok: true, updated_at: new Date().toISOString(), updated_by: s.user.id });
    if (res.error) throw new Error(res.error.message);
    if (!res.data?.length) throw new Error(CHANGED_DRAFT);
    return "Fasilitas dikonfirmasi dan aktif.";
  });
}

export async function closeNonCashAgreement(fd: FormData) {
  const s = await requirePermission("facility.write");
  const id = str(fd, "id");
  await act(backTo(id), async () => {
    const row = await loadAgreement(id);
    if (!row) throw new Error("Fasilitas tidak ditemukan.");
    if (row.status !== "ACTIVE") throw new Error(`Fasilitas berstatus ${row.status}, hanya fasilitas ACTIVE yang bisa ditutup.`);
    const res = await db()
      .from("bank_noncash_agreement")
      .update({ status: "CLOSED", updated_at: new Date().toISOString(), updated_by: s.user.id })
      .eq("id", id);
    if (res.error) throw new Error(res.error.message);
    return "Fasilitas ditutup.";
  });
}

async function draftOf(id: string) {
  const row = await loadAgreement(id);
  if (!row) throw new Error("Fasilitas tidak ditemukan.");
  if (row.status !== "DRAFT") throw new Error(`Fasilitas berstatus ${row.status}, hanya draf yang bisa diubah atau dibuang.`);
  return row;
}

export async function updateNonCashDraft(_prev: FormState, fd: FormData): Promise<FormState> {
  const s = await requirePermission("facility.write");
  const id = str(fd, "id");
  try {
    const row = await draftOf(id);
    if (str(fd, "seen") !== (row.updated_at ?? "")) throw new Error(CHANGED_DRAFT);
    const input = parseNonCashInput(fields(fd), today());
    await assertBank(input.bankId);
    const res = await writeDraft(id, row.updated_at, { ...agreementColumns(input), updated_at: new Date().toISOString(), updated_by: s.user.id });
    if (res.error) throw new Error(saveError(res.error.message, input.agreementNumber));
    if (!res.data?.length) throw new Error(CHANGED_DRAFT);
  } catch (e) {
    return { error: errMsg(e) };
  }
  revalidatePath("/", "layout");
  redirect(`${backTo(id)}?ok=${encodeURIComponent("Draf disimpan.")}`);
}

export async function discardNonCashDraft(fd: FormData) {
  const s = await requirePermission("facility.write");
  const id = str(fd, "id");
  await act("/bank-loans/noncash-agreements", async () => {
    const row = await draftOf(id);
    if (str(fd, "seen") !== (row.updated_at ?? "")) throw new Error(CHANGED_DRAFT);
    const res = await writeDraft(id, row.updated_at, { status: "CANCELLED", is_deleted: true, updated_at: new Date().toISOString(), updated_by: s.user.id });
    if (res.error) throw new Error(res.error.message);
    if (!res.data?.length) throw new Error(CHANGED_DRAFT);
    return "Draf dibuang. Nomor perjanjiannya bisa dipakai lagi.";
  });
}

const touchDraft = (id: string, updatedAt: string | null | undefined, userId: string) => async () => {
  const res = await writeDraft(id, updatedAt, { updated_at: new Date().toISOString(), updated_by: userId });
  if (res.error) throw new Error(res.error.message);
  if (!res.data?.length) throw new Error(CHANGED_DRAFT);
};

export async function uploadNonCashDocument(fd: FormData) {
  const s = await requirePermission("facility.write");
  const id = str(fd, "id");
  await act(backTo(id), async () => {
    const row = await draftOf(id);
    const name = await addDocument({ entity: "BANK_NONCASH_AGREEMENT", facilityId: id, category: str(fd, "category"), file: fd.get("file"), userId: s.user.id, touch: touchDraft(id, row.updated_at, s.user.id) });
    return `Lampiran ${name} diunggah.`;
  });
}

export async function removeNonCashDocument(fd: FormData) {
  const s = await requirePermission("facility.write");
  const id = str(fd, "id");
  await act(backTo(id), async () => {
    const row = await draftOf(id);
    const name = await removeDocument({ entity: "BANK_NONCASH_AGREEMENT", facilityId: id, documentId: str(fd, "document_id"), touch: touchDraft(id, row.updated_at, s.user.id) });
    return `Lampiran ${name} dihapus.`;
  });
}
