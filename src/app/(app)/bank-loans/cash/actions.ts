"use server";

import { randomUUID } from "node:crypto";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { addDocument, assertDocumentsComplete, removeDocument } from "@/lib/draft-documents";
import { db } from "@/lib/supabase/server";
import { requirePermission } from "@/lib/session";
import { act, errMsg, str, type FormState } from "@/lib/action";
import { today } from "@/lib/today";
import { parseEventInput, parseFacilityInput, type EventType, type FacilityInput } from "@/lib/bank-cash-input";
import type { BankEvent } from "@/lib/calc/bank";
import { closeMonth, loadFacilityRow, writeAmendment, writeEvent } from "./store";

const fields = (fd: FormData): Record<string, string> =>
  Object.fromEntries([...fd.entries()].filter((e): e is [string, string] => typeof e[1] === "string"));

const backTo = (id: string) => `/bank-loans/cash/${encodeURIComponent(id)}`;

function seenOf(fd: FormData): number {
  const seen = str(fd, "seen");
  if (!/^\d+$/.test(seen)) throw new Error("Form tidak lengkap. Muat ulang halaman lalu isi lagi.");
  return Number(seen);
}

const CHANGED_DRAFT = "Draf ini diubah atau diproses pengguna lain sejak form dibuka. Muat ulang halaman, periksa, lalu isi lagi.";

const facilityColumns = (input: FacilityInput) => ({
  bank_id: input.bankId, agreement_number: input.agreementNumber, currency_code: input.currency, facility_type: input.facilityType,
  plafond_amount: input.plafond, start_date: input.start, end_date: input.end, margin_1m: input.margins["1M"] ?? null,
  margin_3m: input.margins["3M"] ?? null, margin_6m: input.margins["6M"] ?? null, arrangement_fee: input.arrangementFee,
  fee_basis: input.feeBasis, fee_tiers: input.feeTiers, fee_payment_days: input.feePaymentDays,
  borrowing_approval_ok: false, boc_approval_ok: false, status: "DRAFT", notes: input.notes,
});

async function assertBank(bankId: string) {
  const bank = await db().from("bank").select("id").eq("id", bankId).eq("is_deleted", false).maybeSingle();
  if (bank.error) throw new Error(bank.error.message);
  if (!bank.data) throw new Error("Bank tidak ditemukan. Pilih bank dari daftar.");
}

const writeDraft = (id: string, updatedAt: string | null | undefined, patch: Record<string, unknown>) => {
  const update = db().from("bank_cash_facility").update(patch).eq("id", id).eq("status", "DRAFT");
  return (updatedAt ? update.eq("updated_at", updatedAt) : update.is("updated_at", null)).select("id");
};

const saveError = (message: string, agreement: string) =>
  /duplicate|unique/i.test(message) ? `Nomor perjanjian ${agreement} sudah dipakai.` : message;

export async function createCashFacility(_prev: FormState, fd: FormData): Promise<FormState> {
  const s = await requirePermission("facility.write");
  let id: string;
  try {
    const input = parseFacilityInput(fields(fd));
    await assertBank(input.bankId);

    const res = await db()
      .from("bank_cash_facility")
      .insert({ ...facilityColumns(input), created_by: s.user.id })
      .select("id")
      .single();
    if (res.error) throw new Error(saveError(res.error.message, input.agreementNumber));
    id = (res.data as { id: string }).id;
  } catch (e) {
    return { error: errMsg(e) };
  }
  revalidatePath("/", "layout");
  redirect(backTo(id));
}

export async function confirmCashFacility(fd: FormData) {
  const s = await requirePermission("facility.write");
  const id = str(fd, "id");
  await act(backTo(id), async () => {
    const row = await loadFacilityRow(id);
    if (!row) throw new Error("Fasilitas tidak ditemukan.");
    if (row.status !== "DRAFT") throw new Error(`Fasilitas berstatus ${row.status}, bukan DRAFT.`);
    if (str(fd, "seen") !== ((row as { updated_at?: string | null }).updated_at ?? "")) throw new Error(CHANGED_DRAFT);
    const missing = [str(fd, "borrowing_ok") === "on" ? "" : "Borrowing Approval", str(fd, "boc_ok") === "on" ? "" : "BOC Approval"].filter(Boolean);
    if (missing.length) throw new Error(`Fasilitas hanya bisa dikonfirmasi bila Borrowing Approval dan BOC Approval sudah dicentang. Belum dicentang: ${missing.join(", ")}.`);
    await assertDocumentsComplete("BANK_CASH_FACILITY", id);
    const res = await writeDraft(id, (row as { updated_at?: string | null }).updated_at, { status: "ACTIVE", borrowing_approval_ok: true, boc_approval_ok: true, updated_at: new Date().toISOString(), updated_by: s.user.id });
    if (res.error) throw new Error(res.error.message);
    if (!res.data?.length) throw new Error(CHANGED_DRAFT);
    return "Fasilitas dikonfirmasi dan aktif.";
  });
}

export async function recordCashEvent(fd: FormData) {
  const s = await requirePermission("facility.write");
  const facilityId = str(fd, "facility_id");
  await act(backTo(facilityId), async () => {
    const draft = parseEventInput(str(fd, "type") as EventType, fields(fd));
    const event: BankEvent = draft.type === "DRAWDOWN" ? { ...draft, id: randomUUID() } : draft;
    await writeEvent({ facilityId, event, seen: seenOf(fd), userId: s.user.id, asOf: today() });
    return "Transaksi dicatat.";
  });
}

export async function reverseCashEvent(fd: FormData) {
  const s = await requirePermission("facility.write");
  const facilityId = str(fd, "facility_id");
  await act(backTo(facilityId), async () => {
    const reversesId = str(fd, "event_id");
    if (!reversesId) throw new Error("Pilih transaksi yang akan dikoreksi.");
    await writeEvent({ facilityId, event: { type: "REVERSAL", reversesId }, seen: seenOf(fd), userId: s.user.id, asOf: today() });
    return "Koreksi dicatat. Transaksi asal tetap tampil dan ditandai dibalik.";
  });
}

export async function closeFeeMonth(fd: FormData) {
  const s = await requirePermission("facility.write");
  const facilityId = str(fd, "facility_id");
  const monthEnd = str(fd, "month_end");
  await act(`${backTo(facilityId)}/fee?month=${encodeURIComponent(monthEnd)}`, async () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(monthEnd)) throw new Error("Tanggal akhir bulan tidak valid.");
    await closeMonth({ facilityId, monthEnd, userId: s.user.id, asOf: today() });
    return `Bulan ${monthEnd} ditutup. Angka tersimpan sebagai snapshot dan tidak bisa diubah.`;
  });
}

export async function amendCashFacility(_prev: FormState, fd: FormData): Promise<FormState> {
  const s = await requirePermission("facility.write");
  const id = str(fd, "facility_id");
  try {
    await writeAmendment({ facilityId: id, raw: fields(fd), userId: s.user.id });
  } catch (e) {
    return { error: errMsg(e) };
  }
  revalidatePath("/", "layout");
  redirect(`${backTo(id)}?ok=${encodeURIComponent("Amandemen dicatat. Syarat baru berlaku mulai tanggal berlakunya, transaksi lama tidak dihitung ulang.")}`);
}

async function draftOf(id: string) {
  const row = await loadFacilityRow(id);
  if (!row) throw new Error("Fasilitas tidak ditemukan.");
  if (row.status !== "DRAFT") throw new Error(`Fasilitas berstatus ${row.status}, hanya draf yang bisa diubah atau dibuang.`);
  return row as typeof row & { updated_at?: string | null };
}

export async function updateCashDraft(_prev: FormState, fd: FormData): Promise<FormState> {
  const s = await requirePermission("facility.write");
  const id = str(fd, "id");
  try {
    const row = await draftOf(id);
    if (str(fd, "seen") !== (row.updated_at ?? "")) throw new Error(CHANGED_DRAFT);
    const input = parseFacilityInput(fields(fd));
    await assertBank(input.bankId);
    const res = await writeDraft(id, row.updated_at, { ...facilityColumns(input), updated_at: new Date().toISOString(), updated_by: s.user.id });
    if (res.error) throw new Error(saveError(res.error.message, input.agreementNumber));
    if (!res.data?.length) throw new Error(CHANGED_DRAFT);
  } catch (e) {
    return { error: errMsg(e) };
  }
  revalidatePath("/", "layout");
  redirect(`${backTo(id)}?ok=${encodeURIComponent("Draf disimpan.")}`);
}

export async function discardCashDraft(fd: FormData) {
  const s = await requirePermission("facility.write");
  const id = str(fd, "id");
  await act("/bank-loans/cash", async () => {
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

export async function uploadCashDocument(fd: FormData) {
  const s = await requirePermission("facility.write");
  const id = str(fd, "id");
  await act(backTo(id), async () => {
    const row = await draftOf(id);
    const name = await addDocument({ entity: "BANK_CASH_FACILITY", facilityId: id, category: str(fd, "category"), file: fd.get("file"), userId: s.user.id, touch: touchDraft(id, row.updated_at, s.user.id) });
    return `Lampiran ${name} diunggah.`;
  });
}

export async function removeCashDocument(fd: FormData) {
  const s = await requirePermission("facility.write");
  const id = str(fd, "id");
  await act(backTo(id), async () => {
    const row = await draftOf(id);
    const name = await removeDocument({ entity: "BANK_CASH_FACILITY", facilityId: id, documentId: str(fd, "document_id"), touch: touchDraft(id, row.updated_at, s.user.id) });
    return `Lampiran ${name} dihapus.`;
  });
}
