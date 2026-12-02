"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/supabase/server";
import { requirePermission } from "@/lib/session";
import { act, errMsg, str, type FormState } from "@/lib/action";
import { today } from "@/lib/today";
import { missingApprovals, parseNonCashInput } from "@/lib/noncash-input";
import { loadAgreement } from "./store";

const fields = (fd: FormData): Record<string, string> =>
  Object.fromEntries([...fd.entries()].filter((e): e is [string, string] => typeof e[1] === "string"));

const backTo = (id: string) => `/bank-loans/noncash-agreements/${encodeURIComponent(id)}`;

export async function createNonCashAgreement(_prev: FormState, fd: FormData): Promise<FormState> {
  const s = await requirePermission("facility.write");
  let id: string;
  try {
    const input = parseNonCashInput(fields(fd), today());
    const bank = await db().from("bank").select("id").eq("id", input.bankId).eq("is_deleted", false).maybeSingle();
    if (bank.error) throw new Error(bank.error.message);
    if (!bank.data) throw new Error("Bank tidak ditemukan. Pilih bank dari daftar.");

    const res = await db()
      .from("bank_noncash_agreement")
      .insert({
        bank_id: input.bankId, agreement_number: input.agreementNumber, facility_type: input.type, currency_code: input.currency,
        plafond_amount: input.plafond, start_date: input.start, end_date: input.end, borrowing_approval_ok: input.borrowingOk,
        boc_approval_ok: input.bocOk, status: input.approved ? "ACTIVE" : "DRAFT", notes: input.notes, created_by: s.user.id,
      })
      .select("id")
      .single();
    if (res.error) {
      throw new Error(/duplicate|unique/i.test(res.error.message) ? `Nomor perjanjian ${input.agreementNumber} sudah dipakai.` : res.error.message);
    }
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
    if (row.end_date < today()) throw new Error(`Tanggal akhir ${row.end_date} sudah lewat. Fasilitas yang sudah berakhir tidak dapat diaktifkan.`);
    const missing = missingApprovals(fields(fd));
    if (missing.length) {
      throw new Error(`Fasilitas hanya bisa dikonfirmasi bila Borrowing Approval dan BOC Approval sudah dicentang. Belum dicentang: ${missing.join(", ")}.`);
    }
    const res = await db()
      .from("bank_noncash_agreement")
      .update({ status: "ACTIVE", borrowing_approval_ok: true, boc_approval_ok: true, updated_at: new Date().toISOString(), updated_by: s.user.id })
      .eq("id", id);
    if (res.error) throw new Error(res.error.message);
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
