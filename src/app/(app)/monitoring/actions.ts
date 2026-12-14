"use server";

import Decimal from "decimal.js";
import { db } from "@/lib/supabase/server";
import { requirePermission } from "@/lib/session";
import { act, str } from "@/lib/action";
import { drawdownLabelsFor, logApproval } from "@/lib/data/txn";
import { runJob } from "@/lib/jobs";
import { money } from "@/lib/format";

const qBack = (fd: FormData) => str(fd, "back") || `/monitoring/invoice-queue/${str(fd, "id")}`;

async function getQueue(id: string) {
  const { data } = await db().from("invoice_interest_queue").select("*, net_amount::text, loan_facility(agreement_number, related_party(sap_party_number))").eq("id", id).eq("is_deleted", false).maybeSingle();
  if (!data) throw new Error("Tagihan tidak ditemukan.");
  return data;
}

export async function approveInvoice(fd: FormData) {
  const s = await requirePermission("invoice.approve");
  await act(qBack(fd), async () => {
    const ids = str(fd, "ids") ? str(fd, "ids").split(",") : [str(fd, "id")];
    let total = new Decimal(0);
    for (const id of ids) {
      const q = await getQueue(id);
      if (q.status !== "PENDING_APPROVAL") throw new Error(`Tagihan ${q.loan_facility.agreement_number} berstatus ${q.status} — hanya yang menunggu persetujuan dapat disetujui.`);
      if (q.created_by && q.created_by === s.user.id) throw new Error("Tagihan yang Anda buat sendiri tidak dapat Anda setujui (pemisahan tugas).");
      await db().from("invoice_interest_queue").update({ status: "APPROVED", approved_by: s.user.id, approved_at: new Date().toISOString(), updated_at: new Date().toISOString(), updated_by: s.user.id }).eq("id", id);
      await logApproval(s, "INVOICE", id, "APPROVE", "PENDING_APPROVAL", "APPROVED", str(fd, "reason") || null);
      total = total.plus(q.net_amount);
    }
    return ids.length > 1 ? `${ids.length} tagihan disetujui (netto ${money(total.toString())}). Kirim ke PamaFix OTC untuk menerbitkan invoice.` : "Tagihan disetujui. Lanjutkan kirim ke PamaFix OTC.";
  });
}

/** Reject: alasan WAJIB. Revise with notes = reject dengan catatan perbaikan (transaksi sumber diperbaiki, job membuat draft baru). */
export async function rejectInvoice(fd: FormData) {
  const s = await requirePermission("invoice.approve");
  await act(qBack(fd), async () => {
    const reason = str(fd, "reason");
    if (!reason) throw new Error("Alasan penolakan wajib diisi.");
    const q = await getQueue(str(fd, "id"));
    if (!["PENDING_APPROVAL", "APPROVED"].includes(q.status)) throw new Error("Tagihan yang sudah dikirim ke OTC dibatalkan di PamaFix OTC.");
    const revise = str(fd, "mode") === "revise";
    await db().from("invoice_interest_queue").update({ status: "REJECTED", reject_reason: reason, updated_at: new Date().toISOString(), updated_by: s.user.id }).eq("id", q.id);
    await logApproval(s, "INVOICE", q.id, revise ? "RETURN" : "REJECT", q.status, "REJECTED", reason);
    return revise ? "Tagihan dikembalikan dengan catatan revisi. Setelah transaksi sumber diperbaiki, draft baru dibuat ulang." : "Tagihan ditolak.";
  });
}

export async function submitInvoiceToOtc(fd: FormData) {
  const s = await requirePermission("invoice.approve");
  await act(qBack(fd), async () => {
    const q = await getQueue(str(fd, "id"));
    if (!["APPROVED", "FAILED"].includes(q.status)) throw new Error("Tagihan harus disetujui PIC Invoice sebelum dikirim ke OTC.");
    const started = Date.now();
    // SIMULASI POST /invoice ke PamaFix OTC — idempotensi: 1 tagihan = 1 invoice
    const { data: ex } = await db().from("ext_otc_invoice").select("invoice_number").eq("queue_id", q.id).maybeSingle();
    const number = ex?.invoice_number ?? `OTC-INT-${new Date().getFullYear()}-${String(Math.floor(Math.random() * 9000) + 1000)}`;
    if (!ex) {
      const { error } = await db().from("ext_otc_invoice").insert({
        invoice_number: number, queue_id: q.id, sap_party_number: q.loan_facility.related_party.sap_party_number,
        amount: q.net_amount, currency_code: q.currency_code, status: "SUBMITTED",
      });
      if (error) {
        await db().from("invoice_interest_queue").update({ status: "FAILED", failure_reason: error.message }).eq("id", q.id);
        await db().from("integration_log").insert({ system: "PAMAFIX_OTC", endpoint: "POST /invoice", direction: "OUT", status_code: 500, success: false, error: error.message, triggered_by: s.user.id });
        await logApproval(s, "INVOICE", q.id, "SUBMIT_FAILED", q.status, "FAILED", error.message);
        throw new Error(`Gagal mengirim ke OTC: ${error.message}. Tagihan ditandai FAILED — gunakan Kirim Ulang.`);
      }
    }
    await db().from("integration_log").insert({ system: "PAMAFIX_OTC", endpoint: "POST /invoice", direction: "OUT", status_code: 201, success: true, duration_ms: Date.now() - started, records: 1, request: { queue_id: q.id, amount: q.net_amount }, response: { invoice_number: number }, triggered_by: s.user.id });
    await db().from("invoice_interest_queue").update({ status: "SUBMITTED", submitted_at: new Date().toISOString(), otc_invoice_number: number, failure_reason: null, updated_at: new Date().toISOString(), updated_by: s.user.id }).eq("id", q.id);
    await logApproval(s, "INVOICE", q.id, q.status === "FAILED" ? "RESUBMIT" : "SUBMIT_OTC", q.status, "SUBMITTED", `Invoice ${number}`);
    return `Terkirim ke PamaFix OTC — nomor ${number}. Status posted ditarik otomatis tiap 2 jam (atau klik Sync OTC).`;
  });
}

export async function generateInvoicesNow(fd: FormData) {
  const s = await requirePermission("transaction.read");
  await act(str(fd, "back") || "/monitoring/invoice-queue", async () => `Generator tagihan: ${await runJob("InvoiceInterestGeneratorJob", s)}`);
}

export async function runReminders(fd: FormData) {
  const s = await requirePermission("transaction.read");
  await act(str(fd, "back") || "/monitoring/reminders", async () => `Pengingat: ${await runJob("ReminderDispatchJob", s)}`);
}

export async function updateRule(fd: FormData) {
  const s = await requirePermission("config.write");
  await act(str(fd, "back") === "/master/configuration" ? "/master/configuration" : "/monitoring/reminders", async () => {
    const min = Number(str(fd, "lead_days_min"));
    const maxS = str(fd, "lead_days_max");
    const max = maxS ? Number(maxS) : null;
    if (!Number.isInteger(min) || min < 0) throw new Error("Lead time minimum harus bilangan bulat ≥ 0.");
    if (max !== null && max < min) throw new Error("Lead time maksimum tidak boleh lebih kecil dari minimum.");
    await db().from("reminder_rule").update({
      lead_days_min: min, lead_days_max: max, is_active: fd.get("is_active") === "on",
      notify_pama: fd.get("notify_pama") === "on", notify_party: fd.get("notify_party") === "on",
      updated_at: new Date().toISOString(), updated_by: s.user.id,
    }).eq("code", str(fd, "code"));
    return `Aturan ${str(fd, "code")} diperbarui.`;
  });
}

export async function resendReminder(fd: FormData) {
  const s = await requirePermission("transaction.read");
  await act("/monitoring/reminders?tab=log", async () => {
    const { data: r } = await db().from("reminder_log").select("*").eq("id", str(fd, "id")).single();
    if (!r) throw new Error("Log tidak ditemukan.");
    if (!r.recipients.length) throw new Error("Penerima kosong — lengkapi email PIC related party di Master lebih dulu.");
    await db().from("reminder_log").update({ status: "SENT", attempt: r.attempt + 1, error: null, sent_at: new Date().toISOString() }).eq("id", r.id);
    await db().from("integration_log").insert({ system: "SMTP", endpoint: "smtp.pama-demo.id:587", direction: "OUT", status_code: 250, success: true, records: 1, triggered_by: s.user.id, response: { resend: r.id } });
    return "Pengingat dikirim ulang.";
  });
}

export async function sendManualReminder(fd: FormData) {
  const s = await requirePermission("transaction.read");
  await act(str(fd, "back") || "/monitoring/due-dates", async () => {
    const ids = fd.getAll("tranche").map(String).filter(Boolean);
    if (!ids.length) throw new Error("Pilih minimal satu baris.");
    const { data: trs } = await db().from("v_tranche_position").select("id, facility_id, tranche_no, last_period_end, outstanding_principal::text").in("id", ids);
    const labels = await drawdownLabelsFor((trs ?? []).map((t) => t.facility_id));
    let n = 0;
    for (const t of trs ?? []) {
      const { data: f } = await db().from("loan_facility").select("agreement_number, currency_code, related_party(pic_emails)").eq("id", t.facility_id).single();
      const party = (f as unknown as { related_party: { pic_emails: string[] } }).related_party;
      const recipients = ["treasury@pama-demo.id", ...(party?.pic_emails ?? [])];
      await db().from("reminder_log").insert({
        rule_code: "R1", dedupe_key: `MANUAL|${t.id}|${Date.now()}|${n}`, facility_id: t.facility_id, entity_type: "TRANCHE", entity_id: t.id,
        subject: `[LMS] Pengingat jatuh tempo ${t.last_period_end} — ${f!.agreement_number} ${labels.get(t.id)}`,
        body: `Outstanding ${f!.currency_code} ${money(t.outstanding_principal)} jatuh tempo ${t.last_period_end}. Dikirim manual oleh ${s.user.full_name}.`,
        recipients, status: "SENT",
      });
      n++;
    }
    return `${n} pengingat manual terkirim.`;
  });
}
