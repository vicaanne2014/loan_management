"use server";

import Decimal from "decimal.js";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/supabase/server";
import { requirePermission } from "@/lib/session";
import { act, errMsg, num, str, type FormState } from "@/lib/action";
import { discardAttachment, storeAttachment } from "@/lib/attachments";
import { allOrNothing, assertSaved } from "@/lib/undo";
import { readXlsx } from "@/lib/excel";
import { addMonths } from "@/lib/calc/engine";

const D = (v: string) => new Decimal(v || 0);

// ================================================================ MASTER BANK / LESSOR
export async function saveMaster(fd: FormData) {
  const s = await requirePermission("master.write");
  const table = str(fd, "table") === "lessor" ? "lessor" : "bank";
  const back = table === "bank" ? "/bank-loans/banks" : "/leasing/lessors";
  await act(back, async () => {
    const code = str(fd, "code").toUpperCase();
    const name = str(fd, "name");
    if (!code || !name) throw new Error("Kode dan nama wajib diisi.");
    const { error } = await db().from(table).insert({ code, name, created_by: s.user.id });
    if (error) throw new Error(error.message.includes("duplicate") ? `Kode ${code} sudah dipakai.` : error.message);
    return `${name} ditambahkan.`;
  });
}

export async function deleteMaster(fd: FormData) {
  const s = await requirePermission("master.write");
  const table = str(fd, "table") === "lessor" ? "lessor" : "bank";
  const back = table === "bank" ? "/bank-loans/banks" : "/leasing/lessors";
  await act(back, async () => {
    const id = str(fd, "id");
    const child = table === "bank" ? "bank_loan" : "leasing_contract";
    const { count } = await db().from(child).select("id", { count: "exact", head: true }).eq(`${table === "bank" ? "bank_id" : "lessor_id"}`, id).eq("is_deleted", false).neq("status", "PAID_OFF");
    if (count) throw new Error(`Tidak dapat dihapus — masih dirujuk ${count} ${table === "bank" ? "agreement" : "kontrak"} aktif.`);
    await db().from(table).update({ is_deleted: true, is_active: false, updated_at: new Date().toISOString(), updated_by: s.user.id }).eq("id", id);
    return "Dihapus (soft delete).";
  });
}

// ================================================================ BANK LOAN
function equalSchedule(start: string, n: number, everyMonths: number, principal: string, rate: string) {
  const out: { installment_no: number; due_date: string; principal: string; interest: string }[] = [];
  let bal = D(principal);
  const each = D(principal).div(n).toDecimalPlaces(2);
  for (let i = 1; i <= n; i++) {
    const due = addMonths(start, everyMonths * i);
    const prev = addMonths(start, everyMonths * (i - 1));
    const days = Math.round((Date.parse(due) - Date.parse(prev)) / 86_400_000);
    const p = i === n ? bal : each;
    // alat bantu saja — bunga final mengikuti dokumen bank (TIDAK dihitung ulang sistem)
    out.push({ installment_no: i, due_date: due, principal: p.toFixed(4), interest: bal.times(D(rate)).times(days).div(360).toDecimalPlaces(2).toFixed(4) });
    bal = bal.minus(p);
  }
  return out;
}

export async function createBankLoan(_: FormState, fd: FormData): Promise<FormState> {
  const s = await requirePermission("facility.write");
  let id = "";
  try {
    const row = {
      bank_id: str(fd, "bank_id"), agreement_number: str(fd, "agreement_number"), currency_code: str(fd, "currency_code"),
      limit_amount: num(fd, "limit_amount"), interest_type: str(fd, "interest_type"), rate_description: str(fd, "rate_description") || null,
      start_date: str(fd, "start_date"), end_date: str(fd, "end_date"), boc_fulfilled: fd.get("boc_ok") === "on", status: "ACTIVE",
      notes: str(fd, "notes") || null, created_by: s.user.id,
    };
    if (!row.bank_id || !row.agreement_number || !row.limit_amount || !row.start_date || !row.end_date) throw new Error("Bank, nomor agreement, limit, dan periode wajib diisi.");
    if (!row.boc_fulfilled) throw new Error("Centang Borrowing Approval of Commissioner (paper berbeda dari intercompany) dan lampirkan dokumennya.");
    const boc = fd.get("file_boc") as File;
    if (!boc?.size) throw new Error("Lampirkan dokumen persetujuan BoC.");
    let sched: { installment_no: number; due_date: string; principal: string; interest: string }[] = [];
    const xl = fd.get("schedule_file") as File;
    if (xl?.size) {
      const { rows } = await readXlsx(xl, ["No", "Jatuh Tempo", "Pokok", "Bunga"]);
      sched = rows.map((r) => ({ installment_no: Number(r["No"]), due_date: r["Jatuh Tempo"].slice(0, 10), principal: D(r["Pokok"]).toFixed(4), interest: D(r["Bunga"]).toFixed(4) }));
    } else {
      const n = Number(str(fd, "installments") || 0);
      if (n > 0) sched = equalSchedule(row.start_date, n, Number(str(fd, "every_months") || 3), row.limit_amount, str(fd, "rate") ? D(str(fd, "rate")).div(100).toString() : "0");
    }
    const tot = sched.reduce((a, x) => a.plus(x.principal), new Decimal(0));
    if (tot.gt(D(row.limit_amount).plus("0.01"))) throw new Error(`Total pokok jadwal ${tot.toFixed(2)} melebihi limit.`);

    id = await allOrNothing(async (onFailure) => {
      const { data, error } = await db().from("bank_loan").insert(row).select("id").single();
      if (error) throw new Error(error.message.includes("ux_bank_loan") ? "Nomor agreement sudah dipakai." : error.message);
      onFailure(() => db().from("bank_loan").delete().eq("id", data.id));
      const attach = async (file: File, category: string) => {
        const saved = await storeAttachment({ file, entityType: "BANK_LOAN", entityId: data.id, category, userId: s.user.id });
        onFailure(() => discardAttachment(saved));
      };
      await attach(boc, "BOC_APPROVAL");
      const agr = fd.get("file_agreement") as File;
      if (agr?.size) await attach(agr, "AGREEMENT");
      if (sched.length) assertSaved(await db().from("bank_repayment_schedule").insert(sched.map((x) => ({ ...x, bank_loan_id: data.id }))));
      return data.id as string;
    });
  } catch (e) {
    return { error: errMsg(e) };
  }
  revalidatePath("/bank-loans");
  redirect(`/bank-loans/${id}?ok=${encodeURIComponent("Bank loan tersimpan.")}`);
}

export async function recordBankPayment(fd: FormData) {
  const s = await requirePermission("facility.write");
  const loan = str(fd, "loanId");
  await act(`/bank-loans/${loan}`, async () => {
    const paid = str(fd, "paid_date");
    if (!paid) throw new Error("Isi tanggal bayar.");
    await db().from("bank_repayment_schedule").update({
      paid_date: paid, paid_principal: num(fd, "paid_principal") || null, paid_interest: num(fd, "paid_interest") || null, payment_ref: str(fd, "payment_ref") || null,
    }).eq("id", str(fd, "id"));
    await db().from("audit_log").insert({ entity_type: "bank_repayment_schedule", entity_id: str(fd, "id"), action: "PAYMENT", actor_id: s.user.id, actor_name: s.user.full_name, changes: { paid_date: paid, ref: str(fd, "payment_ref") } });
    return "Realisasi pembayaran tercatat.";
  });
}

export async function reverseBankPayment(fd: FormData) {
  const s = await requirePermission("facility.write");
  const loan = str(fd, "loanId");
  await act(`/bank-loans/${loan}`, async () => {
    if (!str(fd, "reason")) throw new Error("Alasan pembatalan wajib.");
    await db().from("bank_repayment_schedule").update({ paid_date: null, paid_principal: null, paid_interest: null, payment_ref: null }).eq("id", str(fd, "id"));
    await db().from("audit_log").insert({ entity_type: "bank_repayment_schedule", entity_id: str(fd, "id"), action: "PAYMENT_REVERSED", actor_id: s.user.id, actor_name: s.user.full_name, changes: { reason: str(fd, "reason") } });
    return "Realisasi dibatalkan — tercatat di jejak audit.";
  });
}

export async function deleteBankLoan(fd: FormData) {
  const s = await requirePermission("facility.write");
  await act("/bank-loans", async () => {
    const id = str(fd, "id");
    const { count } = await db().from("bank_repayment_schedule").select("id", { count: "exact", head: true }).eq("bank_loan_id", id).not("paid_date", "is", null);
    if (count) throw new Error("Sudah ada realisasi pembayaran — batalkan realisasinya lebih dulu (reversal).");
    await db().from("bank_loan").update({ is_deleted: true, status: "CANCELLED", updated_at: new Date().toISOString(), updated_by: s.user.id }).eq("id", id);
    return "Bank loan dihapus (soft delete).";
  });
}

// ================================================================ BANK LOAN NON-CASH (bank garansi, LC) — OQ-27
// Murni monitoring: TIDAK ada approval gate, TIDAK ada perhitungan bunga. Lihat docs/OPEN-QUESTIONS.md OQ-27.
export async function createNonCash(_: FormState, fd: FormData): Promise<FormState> {
  const s = await requirePermission("facility.write");
  let id = "";
  try {
    const row = {
      bank_id: str(fd, "bank_id"), instrument_type: str(fd, "instrument_type"), instrument_number: str(fd, "instrument_number"),
      beneficiary_name: str(fd, "beneficiary_name"), guarantee_amount: num(fd, "guarantee_amount"), currency_code: str(fd, "currency_code"),
      issue_date: str(fd, "issue_date"), expiry_date: str(fd, "expiry_date"), status: "ACTIVE",
      notes: str(fd, "notes") || null, created_by: s.user.id,
    };
    if (!row.bank_id || !row.instrument_number || !row.beneficiary_name || !row.guarantee_amount || !row.issue_date || !row.expiry_date) {
      throw new Error("Bank, nomor instrumen, customer/beneficiary, nilai jaminan, dan tanggal wajib diisi.");
    }
    if (row.expiry_date <= row.issue_date) throw new Error("Tanggal jatuh tempo harus setelah tanggal terbit.");
    const { data, error } = await db().from("bank_noncash_facility").insert(row).select("id").single();
    if (error) throw new Error(error.message.includes("ux_bank_noncash_facility") ? "Nomor instrumen sudah dipakai." : error.message);
    id = data.id;
    const doc = fd.get("file_instrument") as File;
    if (doc?.size) await storeAttachment({ file: doc, entityType: "BANK_NONCASH", entityId: id, category: "INSTRUMENT", userId: s.user.id });
  } catch (e) {
    return { error: errMsg(e) };
  }
  revalidatePath("/bank-loans/noncash");
  redirect(`/bank-loans/noncash/${id}?ok=${encodeURIComponent("Instrumen non-cash tersimpan.")}`);
}

export async function releaseNonCash(fd: FormData) {
  const s = await requirePermission("facility.write");
  const id = str(fd, "id");
  await act(`/bank-loans/noncash/${id}`, async () => {
    const reason = str(fd, "reason");
    if (!reason) throw new Error("Alasan/catatan pencairan atau berakhirnya instrumen wajib diisi.");
    const released = str(fd, "released_date") || new Date().toISOString().slice(0, 10);
    await db().from("bank_noncash_facility").update({
      status: "RELEASED", released_date: released, released_reason: reason, updated_at: new Date().toISOString(), updated_by: s.user.id,
    }).eq("id", id);
    return "Instrumen ditandai selesai/dicairkan.";
  });
}

export async function deleteNonCash(fd: FormData) {
  const s = await requirePermission("facility.write");
  await act("/bank-loans/noncash", async () => {
    const id = str(fd, "id");
    await db().from("bank_noncash_facility").update({ is_deleted: true, status: "CANCELLED", updated_at: new Date().toISOString(), updated_by: s.user.id }).eq("id", id);
    return "Instrumen dihapus (soft delete).";
  });
}

// ================================================================ LEASING
function leasingSchedule(start: string, financed: string, months: number, annualRate: string, method: string) {
  const out: { installment_no: number; due_date: string; principal: string; interest: string }[] = [];
  const P = D(financed);
  const r = D(annualRate).div(12);
  let bal = P;
  const annuity = r.isZero() ? P.div(months) : P.times(r).div(new Decimal(1).minus(r.plus(1).pow(-months)));
  for (let i = 1; i <= months; i++) {
    let interest: Decimal, principal: Decimal;
    if (method === "FLAT") { interest = P.times(r); principal = P.div(months); }
    else { interest = bal.times(r); principal = annuity.minus(interest); }
    if (i === months) principal = bal;
    out.push({ installment_no: i, due_date: addMonths(start, i), principal: principal.toDecimalPlaces(2).toFixed(4), interest: interest.toDecimalPlaces(2).toFixed(4) });
    bal = bal.minus(principal.toDecimalPlaces(2));
  }
  return out;
}

export async function createLeasing(_: FormState, fd: FormData): Promise<FormState> {
  const s = await requirePermission("facility.write");
  let id = "";
  try {
    const acq = num(fd, "acquisition_value");
    const dp = num(fd, "down_payment") || "0";
    const months = Number(str(fd, "tenor_months"));
    const rate = D(num(fd, "rate_pct")).div(100).toString();
    const row = {
      lessor_id: str(fd, "lessor_id"), contract_number: str(fd, "contract_number"), asset_description: str(fd, "asset_description"),
      asset_serial: str(fd, "asset_serial") || null, fixed_asset_number: str(fd, "fixed_asset_number") || null, currency_code: str(fd, "currency_code"),
      acquisition_value: acq, down_payment: dp, financed_amount: D(acq).minus(dp).toFixed(4), tenor_months: months, interest_rate: rate,
      start_date: str(fd, "start_date"), status: "ACTIVE", created_by: s.user.id,
    };
    if (!row.lessor_id || !row.contract_number || !row.asset_description || !acq || !months || !row.start_date) throw new Error("Lembaga, nomor kontrak, aset, nilai, tenor, dan tanggal mulai wajib diisi.");
    if (D(dp).gte(acq)) throw new Error("Uang muka harus lebih kecil dari nilai perolehan.");
    const { data, error } = await db().from("leasing_contract").insert(row).select("id").single();
    if (error) throw new Error(error.message.includes("ux_leasing_contract") ? "Nomor kontrak sudah dipakai." : error.message);
    id = data.id;
    const agr = fd.get("file_agreement") as File;
    if (agr?.size) await storeAttachment({ file: agr, entityType: "LEASING", entityId: id, category: "AGREEMENT", userId: s.user.id });
    let sched = leasingSchedule(row.start_date, row.financed_amount, months, rate, str(fd, "method") || "ANNUITY");
    const xl = fd.get("schedule_file") as File;
    if (xl?.size) {
      const { rows } = await readXlsx(xl, ["No", "Jatuh Tempo", "Pokok", "Bunga"]);
      sched = rows.map((r) => ({ installment_no: Number(r["No"]), due_date: r["Jatuh Tempo"].slice(0, 10), principal: D(r["Pokok"]).toFixed(4), interest: D(r["Bunga"]).toFixed(4) }));
    }
    await db().from("leasing_installment").insert(sched.map((x) => ({ ...x, leasing_contract_id: id })));
  } catch (e) {
    return { error: errMsg(e) };
  }
  revalidatePath("/leasing");
  redirect(`/leasing/${id}?ok=${encodeURIComponent("Kontrak leasing tersimpan.")}`);
}

export async function recordLeasingPayment(fd: FormData) {
  const s = await requirePermission("facility.write");
  const c = str(fd, "contractId");
  await act(`/leasing/${c}`, async () => {
    if (!str(fd, "paid_date")) throw new Error("Isi tanggal bayar.");
    await db().from("leasing_installment").update({ paid_date: str(fd, "paid_date"), paid_amount: num(fd, "paid_amount") || null, payment_ref: str(fd, "payment_ref") || null }).eq("id", str(fd, "id"));
    await db().from("audit_log").insert({ entity_type: "leasing_installment", entity_id: str(fd, "id"), action: "PAYMENT", actor_id: s.user.id, actor_name: s.user.full_name, changes: { paid_date: str(fd, "paid_date") } });
    return "Pembayaran cicilan tercatat.";
  });
}

export async function deleteLeasing(fd: FormData) {
  const s = await requirePermission("facility.write");
  await act("/leasing", async () => {
    const id = str(fd, "id");
    const { count } = await db().from("leasing_installment").select("id", { count: "exact", head: true }).eq("leasing_contract_id", id).not("paid_date", "is", null);
    if (count) throw new Error("Sudah ada cicilan terbayar — kontrak tidak dapat dihapus.");
    await db().from("leasing_contract").update({ is_deleted: true, status: "CANCELLED", updated_at: new Date().toISOString(), updated_by: s.user.id }).eq("id", id);
    return "Kontrak dihapus (soft delete).";
  });
}
