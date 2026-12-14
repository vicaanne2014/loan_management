"use server";

import Decimal from "decimal.js";
import { db } from "@/lib/supabase/server";
import { requirePermission } from "@/lib/session";
import { act, num, str } from "@/lib/action";
import { today } from "@/lib/today";
import { loadAgreement } from "./store";

const back = (id: string) => `/bank-loans/noncash-agreements/${id}`;

export async function recordNonCashUsage(fd: FormData) {
  const s = await requirePermission("facility.write");
  const id = str(fd, "agreement_id");
  await act(back(id), async () => {
    const agreement = await loadAgreement(id);
    if (!agreement || agreement.status !== "ACTIVE") throw new Error("Pemakaian hanya bisa dicatat pada fasilitas aktif.");
    const row = {
      agreement_id: id, instrument_no: str(fd, "instrument_no"), beneficiary: str(fd, "beneficiary"), amount: num(fd, "amount"),
      issue_date: str(fd, "issue_date"), expiry_date: str(fd, "expiry_date"),
    };
    if (Object.values(row).some((v) => !v)) throw new Error("Semua isian wajib diisi.");
    const fees = { opening_fee: num(fd, "opening_fee") || "0", acceptance_fee: num(fd, "acceptance_fee") || "0" };
    if (![row.amount, fees.opening_fee, fees.acceptance_fee].every((v) => /^\d+(\.\d+)?$/.test(v)) || !new Decimal(row.amount).gt(0)) throw new Error("Nilai dan fee harus angka, nilai lebih dari nol.");
    if (row.expiry_date < row.issue_date) throw new Error("Jatuh tempo sebelum tanggal terbit.");
    const open = await db().from("noncash_usage").select("amount::text").eq("agreement_id", id).is("closed_date", null);
    if (open.error) throw new Error(open.error.message);
    const used = ((open.data ?? []) as unknown as { amount: string }[]).reduce((a, u) => a.plus(u.amount), new Decimal(0));
    const remaining = new Decimal(agreement.plafond_amount).minus(used);
    if (new Decimal(row.amount).gt(remaining)) throw new Error(`Nilai melebihi sisa plafon (${remaining.toFixed(2)}).`);
    const { error } = await db().from("noncash_usage").insert({ ...row, ...fees, created_by: s.user.id });
    if (error) throw new Error(error.message);
    return "Pemakaian dicatat.";
  });
}

export async function closeNonCashUsage(fd: FormData) {
  const s = await requirePermission("facility.write");
  await act(back(str(fd, "agreement_id")), async () => {
    const { error } = await db().from("noncash_usage").update({ closed_date: today(), updated_at: new Date().toISOString(), updated_by: s.user.id }).eq("id", str(fd, "id"));
    if (error) throw new Error(error.message);
    return "Instrumen ditandai selesai.";
  });
}
