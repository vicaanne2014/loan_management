"use server";

import Decimal from "decimal.js";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/supabase/server";
import { requirePermission } from "@/lib/session";
import { act, errMsg, num, str, type FormState } from "@/lib/action";
import { storeAttachment } from "@/lib/attachments";
import { readXlsx } from "@/lib/excel";
import { addMonths } from "@/lib/calc/engine";
import { optional } from "@/lib/optional";
import { quarterlySchedule } from "@/lib/calc/leasing";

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
    const id = str(fd, "id");
    const contact = Object.fromEntries(["address", "pic_name", "pic_email"].map((k) => [k, str(fd, k) || null]).filter(([, v]) => id || v));
    const { error } = id
      ? await db().from(table).update({ code, name, ...contact, updated_at: new Date().toISOString(), updated_by: s.user.id }).eq("id", id)
      : await db().from(table).insert({ code, name, ...contact, created_by: s.user.id });
    if (error) throw new Error(error.message.includes("duplicate") ? `Kode ${code} sudah dipakai.` : error.message);
    return id ? `${name} diperbarui.` : `${name} ditambahkan.`;
  });
}

export async function deleteMaster(fd: FormData) {
  const s = await requirePermission("master.write");
  const table = str(fd, "table") === "lessor" ? "lessor" : "bank";
  const back = table === "bank" ? "/bank-loans/banks" : "/leasing/lessors";
  await act(back, async () => {
    const id = str(fd, "id");
    const children = table === "bank" ? ["bank_cash_facility"] : ["leasing_contract"];
    let count = 0;
    for (const child of children) {
      const res = await db().from(child).select("id", { count: "exact", head: true }).eq(table === "bank" ? "bank_id" : "lessor_id", id).eq("is_deleted", false).neq("status", child === "bank_cash_facility" ? "CANCELLED" : "PAID_OFF");
      if (res.error) throw new Error(`Tidak dapat memeriksa rujukan ${child}: ${res.error.message}`);
      count += res.count ?? 0;
    }
    if (count) throw new Error(`Tidak dapat dihapus — masih dirujuk ${count} ${table === "bank" ? "agreement" : "kontrak"} aktif.`);
    await db().from(table).update({ is_deleted: true, is_active: false, updated_at: new Date().toISOString(), updated_by: s.user.id }).eq("id", id);
    return "Dihapus (soft delete).";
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

async function leasingUsed(agreementId: string) {
  const res = await db().from("leasing_contract").select("financed_amount::text, leasing_installment(principal::text, paid_date)").eq("agreement_id", agreementId).eq("is_deleted", false);
  if (res.error) throw new Error(res.error.message);
  const rows = (res.data ?? []) as unknown as { financed_amount: string; leasing_installment: { principal: string; paid_date: string | null }[] }[];
  return rows.reduce((total, c) => c.leasing_installment.filter((i) => i.paid_date).reduce((t, i) => t.minus(i.principal), total.plus(c.financed_amount)), D("0"));
}

export async function createLeasingAgreement(fd: FormData) {
  const s = await requirePermission("facility.write");
  await act("/leasing/agreements", async () => {
    const row = {
      lessor_id: str(fd, "lessor_id"), agreement_number: str(fd, "agreement_number"), currency_code: str(fd, "currency_code"),
      plafond_amount: num(fd, "plafond_amount"), start_date: str(fd, "start_date"), end_date: str(fd, "end_date"), created_by: s.user.id,
    };
    if (Object.values(row).some((v) => !v)) throw new Error("Semua isian wajib diisi.");
    if (!D(row.plafond_amount).gt(0)) throw new Error("Plafon harus lebih dari nol.");
    if (row.end_date <= row.start_date) throw new Error("Tanggal akhir harus setelah tanggal mulai.");
    const { error } = await db().from("leasing_agreement").insert(row);
    if (error) throw new Error(/duplicate|unique/i.test(error.message) ? "Nomor agreement sudah dipakai." : error.message);
    return "Master agreement tersimpan sebagai DRAFT. Centang approval untuk mengaktifkan.";
  });
}

export async function approveLeasingAgreement(fd: FormData) {
  const s = await requirePermission("facility.write");
  await act("/leasing/agreements", async () => {
    if (!fd.get("borrowing_ok") || !fd.get("boc_ok")) throw new Error("Borrowing Approval dan BOC Approval harus dicentang keduanya.");
    const file = fd.get("file") as File | null;
    if (!file?.size) throw new Error("Lampirkan dokumen persetujuan.");
    await storeAttachment({ file, entityType: "LEASING_AGREEMENT", entityId: str(fd, "id"), category: "AGREEMENT", userId: s.user.id });
    const { error } = await db().from("leasing_agreement")
      .update({ borrowing_approval_ok: true, boc_approval_ok: true, status: "ACTIVE", updated_at: new Date().toISOString(), updated_by: s.user.id })
      .eq("id", str(fd, "id")).eq("status", "DRAFT");
    if (error) throw new Error(error.message);
    return "Master agreement aktif.";
  });
}

const serialsOf = (text: string) => text.split(/[\n,;]+/).map((s) => s.trim()).filter(Boolean);

function firstDueOf(value: string, start: string) {
  if (value && value <= start) throw new Error("Jatuh tempo pertama harus sesudah tanggal mulai.");
  return value || undefined;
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
      asset_serial: serialsOf(str(fd, "asset_serial")).join(", ") || null, fixed_asset_number: str(fd, "fixed_asset_number") || null, currency_code: str(fd, "currency_code"),
      acquisition_value: acq, down_payment: dp, financed_amount: D(acq).minus(dp).toFixed(4), tenor_months: months, interest_rate: rate,
      start_date: str(fd, "start_date"), status: "ACTIVE", created_by: s.user.id,
    };
    if (!row.lessor_id || !row.contract_number || !row.asset_description || !acq || !months || !row.start_date) throw new Error("Lembaga, nomor kontrak, aset, nilai, tenor, dan tanggal mulai wajib diisi.");
    if (D(dp).gte(acq)) throw new Error("Uang muka harus lebih kecil dari nilai perolehan.");
    const units = Number(num(fd, "unit_count") || 0);
    if (units && serialsOf(str(fd, "asset_serial")).length > units) throw new Error(`Nomor seri lebih banyak daripada jumlah unit (${units}).`);
    const master = await optional<{ id: string; status: string; currency_code: string; plafond_amount: string }>(
      db().from("leasing_agreement").select("id, status, currency_code, plafond_amount::text"));
    const extra: Record<string, string | number> = {};
    if (master.ready) {
      const agreement = master.rows.find((a) => a.id === str(fd, "agreement_id"));
      if (!agreement || agreement.status !== "ACTIVE") throw new Error("Pilih master agreement yang sudah disetujui (Borrowing dan BOC Approval).");
      if (agreement.currency_code !== row.currency_code) throw new Error(`Mata uang kontrak harus ${agreement.currency_code}, sama dengan master agreement.`);
      const remaining = D(agreement.plafond_amount).minus(await leasingUsed(agreement.id));
      if (D(row.financed_amount).gt(remaining)) throw new Error(`Pembiayaan melebihi sisa plafon master agreement (${remaining.toFixed(2)}).`);
      extra.agreement_id = agreement.id;
      for (const k of ["po_number", "pjb_number", "bast_date", "location"]) if (str(fd, k)) extra[k] = str(fd, k);
      for (const k of ["unit_count", "ppn_amount", "deposit_amount"]) if (num(fd, k)) extra[k] = num(fd, k);
    }
    const { data, error } = await db().from("leasing_contract").insert({ ...row, ...extra }).select("id").single();
    if (error) throw new Error(error.message.includes("ux_leasing_contract") ? "Nomor kontrak sudah dipakai." : error.message);
    id = data.id;
    const agr = fd.get("file_agreement") as File;
    if (agr?.size) await storeAttachment({ file: agr, entityType: "LEASING", entityId: id, category: "AGREEMENT", userId: s.user.id });
    let sched = str(fd, "method") === "QUARTERLY"
      ? quarterlySchedule(row.start_date, row.financed_amount, months, rate, firstDueOf(str(fd, "first_due"), row.start_date))
      : leasingSchedule(row.start_date, row.financed_amount, months, rate, str(fd, "method") || "ANNUITY");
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
