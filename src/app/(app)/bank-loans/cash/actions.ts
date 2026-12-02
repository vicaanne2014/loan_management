"use server";

import { randomUUID } from "node:crypto";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/supabase/server";
import { requirePermission } from "@/lib/session";
import { act, errMsg, str, type FormState } from "@/lib/action";
import { today } from "@/lib/today";
import { parseEventInput, parseFacilityInput, type EventType } from "@/lib/bank-cash-input";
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

export async function createCashFacility(_prev: FormState, fd: FormData): Promise<FormState> {
  const s = await requirePermission("facility.write");
  let id: string;
  try {
    const input = parseFacilityInput(fields(fd));
    const bank = await db().from("bank").select("id").eq("id", input.bankId).eq("is_deleted", false).maybeSingle();
    if (bank.error) throw new Error(bank.error.message);
    if (!bank.data) throw new Error("Bank tidak ditemukan. Pilih bank dari daftar.");

    const res = await db()
      .from("bank_cash_facility")
      .insert({
        bank_id: input.bankId, agreement_number: input.agreementNumber, currency_code: input.currency, facility_type: input.facilityType,
        plafond_amount: input.plafond, start_date: input.start, end_date: input.end, margin_1m: input.margins["1M"] ?? null,
        margin_3m: input.margins["3M"] ?? null, margin_6m: input.margins["6M"] ?? null, arrangement_fee: input.arrangementFee,
        fee_basis: input.feeBasis, fee_tiers: input.feeTiers, fee_payment_days: input.feePaymentDays,
        borrowing_approval_ok: input.borrowingOk, boc_approval_ok: input.bocOk, status: input.approved ? "ACTIVE" : "DRAFT",
        notes: input.notes, created_by: s.user.id,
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
  redirect(backTo(id));
}

export async function confirmCashFacility(fd: FormData) {
  const s = await requirePermission("facility.write");
  const id = str(fd, "id");
  await act(backTo(id), async () => {
    const row = await loadFacilityRow(id);
    if (!row) throw new Error("Fasilitas tidak ditemukan.");
    if (row.status !== "DRAFT") throw new Error(`Fasilitas berstatus ${row.status}, bukan DRAFT.`);
    const missing = [str(fd, "borrowing_ok") === "on" ? "" : "Borrowing Approval", str(fd, "boc_ok") === "on" ? "" : "BOC Approval"].filter(Boolean);
    if (missing.length) throw new Error(`Fasilitas hanya bisa dikonfirmasi bila Borrowing Approval dan BOC Approval sudah dicentang. Belum dicentang: ${missing.join(", ")}.`);
    const res = await db()
      .from("bank_cash_facility")
      .update({ status: "ACTIVE", borrowing_approval_ok: true, boc_approval_ok: true, updated_at: new Date().toISOString(), updated_by: s.user.id })
      .eq("id", id);
    if (res.error) throw new Error(res.error.message);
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
