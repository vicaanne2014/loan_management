import "server-only";
import Decimal from "decimal.js";
import { db, must } from "@/lib/supabase/server";
import type { Session } from "@/lib/session";
import { today } from "@/lib/today";
import { addDays, addMonths, daysBetween, suggestDays } from "@/lib/calc/engine";
import { createTransaction, drawdownLabelsFor, logApproval } from "@/lib/data/txn";
import { getConfigs } from "@/lib/data/config";
import { FACILITY_COLS, TRANCHE_COLS, type Facility, type Tranche } from "@/lib/data/cols";
import { money } from "@/lib/format";

type Actor = Pick<Session, "user" | "role"> | null;
type JobResult = { message: string; records: number };

/**
 * Semua sinkronisasi membaca tabel ext_* — SIMULASI sistem sumber (PamaFix PTP/OTC/Auth, SAP).
 * Di produksi, isi fungsi `fetch*` diganti panggilan API/RFC sungguhan; sisanya tetap.
 */
async function integration(
  system: string, endpoint: string, direction: "IN" | "OUT", actor: Actor,
  fn: () => Promise<JobResult>,
): Promise<JobResult> {
  const started = Date.now();
  try {
    const r = await fn();
    await db().from("integration_log").insert({
      system, endpoint, direction, status_code: 200, success: true, duration_ms: Date.now() - started,
      records: r.records, request: { simulated: true }, response: { message: r.message }, triggered_by: actor?.user.id ?? null,
    });
    return r;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await db().from("integration_log").insert({
      system, endpoint, direction, status_code: 500, success: false, duration_ms: Date.now() - started,
      records: 0, error: msg, triggered_by: actor?.user.id ?? null,
    });
    throw e;
  }
}

export async function runJob(name: string, actor: Actor): Promise<string> {
  const fn = JOBS[name];
  if (!fn) throw new Error(`Job ${name} tidak dikenal.`);
  const { data: run } = await db().from("job_run").insert({ job_name: name, status: "RUNNING", triggered_by: actor?.user.id ?? null }).select("id").single();
  try {
    const r = await fn(actor);
    await db().from("job_run").update({ status: "SUCCESS", finished_at: new Date().toISOString(), message: r.message }).eq("id", run!.id);
    return r.message;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await db().from("job_run").update({ status: "FAILED", finished_at: new Date().toISOString(), message: msg }).eq("id", run!.id);
    throw e;
  }
}

// ---------------------------------------------------------------- SAP → related party
async function syncSapRelatedParty(actor: Actor): Promise<JobResult> {
  return integration("SAP_BP", "GET /sap/bp?type=related-party (LFA1/KNA1)", "IN", actor, async () => {
    const src = must(await db().from("ext_sap_business_partner").select("*"), "SAP BP");
    const cur = must(await db().from("related_party").select("id, sap_party_number, party_name, tax_id, address, currency_code, is_active, missing_in_sap").eq("is_deleted", false), "related party");
    const bySap = new Map(cur.map((c) => [c.sap_party_number, c]));
    const now = new Date().toISOString();
    let added = 0, updated = 0, missing = 0;
    for (const s of src) {
      const c = bySap.get(s.sap_party_number);
      if (!c) {
        await db().from("related_party").insert({
          sap_party_number: s.sap_party_number, party_name: s.party_name, tax_id: s.tax_id, address: s.address,
          currency_code: s.currency_code, is_active: true, last_synced_at: now, created_by: actor?.user.id ?? null,
        });
        added++;
      } else if (c.party_name !== s.party_name || c.tax_id !== s.tax_id || c.address !== s.address || c.currency_code !== s.currency_code || c.missing_in_sap) {
        // hanya kolom milik SAP yang diperbarui (AM-19)
        await db().from("related_party").update({
          party_name: s.party_name, tax_id: s.tax_id, address: s.address, currency_code: s.currency_code,
          missing_in_sap: false, last_synced_at: now, updated_at: now, updated_by: actor?.user.id ?? null,
        }).eq("id", c.id);
        updated++;
      } else {
        await db().from("related_party").update({ last_synced_at: now }).eq("id", c.id);
      }
    }
    const srcSet = new Set(src.map((s) => s.sap_party_number));
    for (const c of cur) {
      if (!srcSet.has(c.sap_party_number) && !c.missing_in_sap) {
        // hilang dari SAP → nonaktif, TIDAK dihapus
        await db().from("related_party").update({ missing_in_sap: true, is_active: false, updated_at: now, updated_by: actor?.user.id ?? null }).eq("id", c.id);
        missing++;
      }
    }
    return { message: `${src.length} baris SAP · ${added} baru · ${updated} diperbarui · ${missing} ditandai tidak ada di SAP`, records: src.length };
  });
}

// ---------------------------------------------------------------- PamaFix → user & role
async function syncPamafixUser(actor: Actor): Promise<JobResult> {
  return integration("PAMAFIX_AUTH", "GET /pamafix/users?module=FUNDING", "IN", actor, async () => {
    const src = must(await db().from("ext_pamafix_user").select("*"), "user PamaFix");
    const cur = must(await db().from("app_user").select("id, pamafix_user_id"), "user LMS");
    const have = new Map(cur.map((c) => [c.pamafix_user_id, c.id]));
    let updated = 0, deactivated = 0;
    const pendingAccount: string[] = [];
    for (const u of src) {
      const id = have.get(u.pamafix_user_id);
      if (!id) {
        // user baru: akun login dibuat oleh PamaFix (SSO). Di demo ini akun Supabase Auth belum ada
        pendingAccount.push(u.full_name);
        continue;
      }
      await db().from("app_user").update({
        full_name: u.full_name, email: u.email, nik: u.nik, position: u.position, group_name: u.group_name,
        is_active: u.is_active, last_synced_at: new Date().toISOString(),
      }).eq("id", id);
      await db().from("app_user_role").delete().eq("user_id", id);
      const roles = (u.funding_roles as string[]).filter(Boolean);
      if (roles.length) await db().from("app_user_role").insert(roles.map((r) => ({ user_id: id, role: r })));
      if (!u.is_active) deactivated++;
      updated++;
    }
    return {
      message: `${updated} user diperbarui (role & identitas) · ${deactivated} nonaktif` +
        (pendingAccount.length ? ` · ${pendingAccount.length} user baru menunggu akun SSO: ${pendingAccount.join(", ")}` : ""),
      records: src.length,
    };
  });
}

// ---------------------------------------------------------------- PamaFix PTP → drawdown DRAFT
async function syncNoi(actor: Actor): Promise<JobResult> {
  return integration("PAMAFIX_PTP", "GET /noi?status=VERIFIED_WAITING_PAYMENT", "IN", actor, async () => {
    const nois = must(await db().from("ext_pamafix_noi").select("*, amount::text").eq("status", "VERIFIED_WAITING_PAYMENT"), "NOI");
    const created: string[] = [];
    const skipped: string[] = [];
    for (const n of nois) {
      const { data: dup } = await db().from("loan_transaction").select("id").eq("external_ref", n.noi_number).eq("is_deleted", false).maybeSingle();
      if (dup) continue; // anti-duplikasi (AM-13)
      const { data: f } = await db().from("loan_facility").select("id, interest_period_months, status").eq("agreement_number", n.agreement_number).eq("is_deleted", false).maybeSingle();
      if (!f || f.status !== "ACTIVE") {
        skipped.push(`${n.noi_number} (fasilitas ${n.agreement_number} tidak aktif)`);
        continue;
      }
      try {
        await createTransaction(actor, {
          facilityId: f.id, txnType: "DRAWDOWN", disbursementDate: n.disbursement_date,
          days: suggestDays(n.disbursement_date, f.interest_period_months), drawdownAmount: n.amount,
        }, { sourceFlag: "AUTO_PAMAFIX", externalRef: n.noi_number, noticeDate: n.notice_date, remarks: "Ditarik otomatis dari PamaFix PTP — periksa lalu verifikasi" });
        created.push(n.noi_number);
      } catch (e) {
        skipped.push(`${n.noi_number} (${e instanceof Error ? e.message : e})`);
      }
    }
    return {
      message: `${created.length} NOI baru masuk sebagai DRAFT${created.length ? ": " + created.join(", ") : ""}` +
        (skipped.length ? ` · dilewati: ${skipped.join("; ")}` : ""),
      records: created.length,
    };
  });
}

// ---------------------------------------------------------------- SAP clearing → settlement DRAFT
async function syncSapSettlement(actor: Actor): Promise<JobResult> {
  return integration("SAP_FI", "GET /sap/fi/clearing (BSAK/BKPF)", "IN", actor, async () => {
    const rows = must(await db().from("ext_sap_clearing").select("*, amount::text"), "clearing SAP");
    const created: string[] = [];
    const skipped: string[] = [];
    for (const c of rows) {
      const { data: dup } = await db().from("loan_transaction").select("id").eq("external_ref", c.clearing_number).eq("is_deleted", false).maybeSingle();
      if (dup) continue;
      const { data: f } = await db().from("loan_facility").select("id").eq("agreement_number", c.agreement_number).eq("is_deleted", false).maybeSingle();
      if (!f) { skipped.push(`${c.clearing_number} (agreement ${c.agreement_number} tidak ada)`); continue; }
      const trs = must(await db().from("v_tranche_position").select(TRANCHE_COLS).eq("facility_id", f.id).eq("status", "OPEN").order("tranche_no"), "penarikan") as unknown as Tranche[];
      const tr = trs.find((t) => new Decimal(t.outstanding_principal).gte(c.amount)) ?? trs[0];
      if (!tr) { skipped.push(`${c.clearing_number} (tidak ada penarikan terbuka)`); continue; }
      const start = tr.last_period_start ?? tr.disbursement_date;
      const label = (await drawdownLabelsFor([f.id])).get(tr.id) ?? "Penarikan";
      try {
        await createTransaction(actor, {
          facilityId: f.id, txnType: "SETTLEMENT", trancheId: tr.id, disbursementDate: start,
          days: Math.max(0, daysBetween(start, c.document_date)), settlementPrincipal: c.amount, isPeriodRow: false,
        }, {
          sourceFlag: "AUTO_SAP", externalRef: c.clearing_number, noticeDate: c.document_date,
          remarks: `Ditarik dari SAP — ${label} dipilih otomatis (tertua dengan sisa cukup). Periksa sebelum verifikasi.`,
        });
        created.push(c.clearing_number);
      } catch (e) {
        skipped.push(`${c.clearing_number} (${e instanceof Error ? e.message : e})`);
      }
    }
    return {
      message: `${created.length} clearing baru masuk sebagai DRAFT${created.length ? ": " + created.join(", ") : ""}` + (skipped.length ? ` · dilewati: ${skipped.join("; ")}` : ""),
      records: created.length,
    };
  });
}

// ---------------------------------------------------------------- OTC → status posted
async function syncPostedInvoice(actor: Actor): Promise<JobResult> {
  return integration("PAMAFIX_OTC", "GET /invoice/{id}/status", "IN", actor, async () => {
    // simulasi: OTC memposting invoice yang sudah terkirim
    await db().from("ext_otc_invoice").update({ status: "POSTED", posted_at: new Date().toISOString() }).eq("status", "SUBMITTED");
    const posted = must(await db().from("ext_otc_invoice").select("invoice_number, queue_id").eq("status", "POSTED"), "invoice OTC");
    let n = 0;
    for (const p of posted) {
      if (!p.queue_id) continue;
      const { data: q } = await db().from("invoice_interest_queue").select("id, status, transaction_id").eq("id", p.queue_id).maybeSingle();
      if (!q || q.status !== "SUBMITTED") continue;
      await db().from("invoice_interest_queue").update({ status: "POSTED", otc_invoice_number: p.invoice_number, updated_at: new Date().toISOString() }).eq("id", q.id);
      await db().from("loan_transaction").update({ otc_invoice_number: p.invoice_number }).eq("id", q.transaction_id);
      await logApproval(null, "INVOICE", q.id, "OTC_POSTED", "SUBMITTED", "POSTED", `Invoice ${p.invoice_number} berstatus posted di PamaFix OTC`);
      n++;
    }
    return { message: `${n} tagihan berstatus posted di OTC dan ditautkan ke kertas kerja`, records: n };
  });
}

// ---------------------------------------------------------------- tagihan bunga (R3)
async function invoiceGenerator(): Promise<JobResult> {
  const t = today();
  const lead = Number((await getConfigs(["REMINDER_R3_LEAD_DAYS"])).REMINDER_R3_LEAD_DAYS);
  const rows = must(await db().from("loan_transaction")
    .select("id, facility_id, disbursement_date, due_date, interest_amount::text, wht_amount::text, currency_code")
    .eq("is_period_row", true).eq("status", "POSTED").eq("is_deleted", false)
    .gte("due_date", t).lte("due_date", addDays(t, lead)), "baris periode");
  let n = 0;
  for (const r of rows) {
    const { data: ex } = await db().from("invoice_interest_queue").select("id").eq("transaction_id", r.id).eq("is_deleted", false).neq("status", "REJECTED").maybeSingle();
    if (ex) continue; // idempotensi: 1 periode = 1 tagihan
    const net = new Decimal(r.interest_amount).plus(r.wht_amount);
    const { data: q } = await db().from("invoice_interest_queue").insert({
      facility_id: r.facility_id, transaction_id: r.id, period_start: r.disbursement_date, period_end: r.due_date,
      gross_amount: r.interest_amount, wht_amount: r.wht_amount, net_amount: net.toFixed(4), currency_code: r.currency_code,
      status: "PENDING_APPROVAL",
    }).select("id").single();
    await logApproval(null, "INVOICE", q!.id, "GENERATE", null, "PENDING_APPROVAL", `Dibuat otomatis — bunga jatuh tempo dalam ${lead} hari (R3)`);
    n++;
  }
  return { message: `${n} draft tagihan bunga dibuat`, records: n };
}

// ---------------------------------------------------------------- pengingat R1/R2/R3/R6
async function reminderDispatch(actor: Actor): Promise<JobResult> {
  const t = today();
  const rules = new Map(must(await db().from("reminder_rule").select("*").eq("is_active", true), "aturan").map((r) => [r.code, r]));
  const facs = must(await db().from("v_facility_position").select(FACILITY_COLS).eq("status", "ACTIVE"), "fasilitas") as unknown as Facility[];
  const trs = must(await db().from("v_tranche_position").select(TRANCHE_COLS).eq("status", "OPEN"), "penarikan") as unknown as Tranche[];
  const labels = await drawdownLabelsFor(trs.map((x) => x.facility_id));
  const parties = new Map(must(await db().from("related_party").select("id, pic_emails"), "party").map((p) => [p.id, p.pic_emails as string[]]));
  const pama = ["treasury@pama-demo.id"];
  const msgs: { code: string; key: string; fac: Facility; subject: string; body: string }[] = [];

  for (const f of facs) {
    const r2 = rules.get("R2");
    if (r2 && f.days_to_expiry >= r2.lead_days_min && f.days_to_expiry <= (r2.lead_days_max ?? r2.lead_days_min)) {
      msgs.push({ code: "R2", key: `R2|${f.id}|${f.end_date}`, fac: f,
        subject: `[LMS] Fasilitas ${f.agreement_number} berakhir ${f.end_date}`,
        body: `Fasilitas ${f.party_name} berakhir dalam ${f.days_to_expiry} hari. Siapkan perpanjangan (amandemen tenor) bila diperlukan.` });
    }
  }
  for (const tr of trs) {
    const f = facs.find((x) => x.id === tr.facility_id);
    if (!f || !tr.last_period_end) continue;
    const d = daysBetween(t, tr.last_period_end);
    const label = labels.get(tr.id) ?? "Penarikan";
    const r1 = rules.get("R1"), r3 = rules.get("R3"), r6 = rules.get("R6");
    if (r1 && d >= r1.lead_days_min && d <= (r1.lead_days_max ?? r1.lead_days_min)) {
      msgs.push({ code: "R1", key: `R1|${tr.id}|${tr.last_period_end}`, fac: f,
        subject: `[LMS] Outstanding jatuh tempo ${tr.last_period_end} — ${f.agreement_number}`,
        body: `Outstanding ${label} ${f.currency_code} ${money(tr.outstanding_principal)} jatuh tempo ${tr.last_period_end}.` });
    }
    if (r3 && d >= 0 && d <= r3.lead_days_min) {
      msgs.push({ code: "R3", key: `R3|${tr.id}|${tr.last_period_end}`, fac: f,
        subject: `[LMS] Bunga jatuh tempo ${tr.last_period_end} — ${f.agreement_number}`,
        body: `Bunga ${label} periode ${tr.last_period_start} – ${tr.last_period_end} jatuh tempo. Draft tagihan dibuat otomatis.` });
    }
    if (r6 && d < 0) {
      msgs.push({ code: "R6", key: `R6|${tr.id}|${tr.last_period_end}`, fac: f,
        subject: `[LMS] Overdue — ${label} ${f.agreement_number}`,
        body: `Periode bunga berakhir ${tr.last_period_end} (${-d} hari lalu) tanpa pelunasan/rollover tercatat.` });
    }
  }
  let sent = 0;
  for (const m of msgs) {
    const rule = rules.get(m.code)!;
    const recipients = [...(rule.notify_pama ? pama : []), ...(rule.notify_party ? parties.get(m.fac.related_party_id) ?? [] : [])];
    const { error } = await db().from("reminder_log").insert({
      rule_code: m.code, dedupe_key: m.key, facility_id: m.fac.id, entity_type: "FACILITY", entity_id: m.fac.id,
      subject: m.subject, body: m.body, recipients, status: recipients.length ? "SENT" : "FAILED",
      error: recipients.length ? null : "Email PIC related party belum diisi di master",
    });
    if (!error) sent++; // duplikat (dedupe_key) diabaikan — idempotensi
  }
  if (sent) {
    await db().from("integration_log").insert({ system: "SMTP", endpoint: "smtp.pama-demo.id:587", direction: "OUT", status_code: 250, success: true, records: sent, triggered_by: actor?.user.id ?? null, response: { simulated: true } });
  }
  return { message: `${sent} pengingat baru terkirim (${msgs.length - sent} sudah pernah dikirim)`, records: sent };
}

// ---------------------------------------------------------------- rollover periode bunga
const ROLLOVER_WARNING = "Peringatan:";

export async function rolloverTranche(actor: Actor, trancheId: string): Promise<string> {
  const { data: trRaw } = await db().from("v_tranche_position").select(TRANCHE_COLS).eq("id", trancheId).maybeSingle();
  const tr = trRaw as unknown as Tranche | null;
  if (!tr || tr.status !== "OPEN" || !tr.last_period_end) throw new Error("Penarikan tidak terbuka atau belum punya baris periode.");
  const { data: f } = await db().from("loan_facility").select("interest_period_months, end_date").eq("id", tr.facility_id).single();
  const start = tr.last_period_end;
  const label = (await drawdownLabelsFor([tr.facility_id])).get(tr.id) ?? "Penarikan";
  const days = daysBetween(start, addMonths(start, f!.interest_period_months));
  await createTransaction(actor, {
    facilityId: tr.facility_id, txnType: "ROLLOVER", trancheId: tr.id, disbursementDate: start, days,
  }, {
    sourceFlag: "SYSTEM", precedingTransactionId: tr.last_period_transaction_id,
    remarks: `Rollover bunga ${label}: pokok belum dilunasi, dibungakan kembali ${days} hari. Tidak ada penalti.`,
  });
  const periodEnd = addDays(start, days);
  const warning = periodEnd > f!.end_date ? ` ${ROLLOVER_WARNING} periode berakhir ${periodEnd}, melewati akhir fasilitas ${f!.end_date}.` : "";
  return `Baris rollover ${label} (${start} + ${days} hari) dibuat sebagai DRAFT.${warning}`;
}

async function rolloverJob(actor: Actor): Promise<JobResult> {
  const t = today();
  const trs = must(await db().from("v_tranche_position").select(TRANCHE_COLS).eq("status", "OPEN").lte("last_period_end", t).gte("last_period_end", addDays(t, -30)), "penarikan") as unknown as Tranche[];
  const done: string[] = [];
  const fail: string[] = [];
  for (const tr of trs) {
    if (tr.last_period_status !== "POSTED") continue; // tunggu baris sebelumnya final
    try { done.push(await rolloverTranche(actor, tr.id)); } catch (e) { fail.push(e instanceof Error ? e.message : String(e)); }
  }
  const warned = done.filter((m) => m.includes(ROLLOVER_WARNING));
  return { message: `${done.length} rollover dibuat (penarikan overdue ≤ 30 hari)` + (warned.length ? ` · ${warned.join(" ")}` : "") + (fail.length ? ` · gagal: ${fail.join("; ")}` : ""), records: done.length };
}

async function facilityExpiry(): Promise<JobResult> {
  const t = today();
  const rows = must(await db().from("loan_facility").select("id, agreement_number").eq("status", "ACTIVE").lt("end_date", t).eq("is_deleted", false), "fasilitas");
  for (const r of rows) {
    await db().from("loan_facility").update({ status: "EXPIRED", updated_at: new Date().toISOString() }).eq("id", r.id);
    await logApproval(null, "FACILITY", r.id, "EXPIRE", "ACTIVE", "EXPIRED", "Melewati tanggal akhir fasilitas (FacilityExpiryJob)");
  }
  return { message: `${rows.length} fasilitas ditandai kadaluarsa`, records: rows.length };
}

const noop = (msg: string) => async (): Promise<JobResult> => ({ message: msg, records: 0 });

export const JOBS: Record<string, (a: Actor) => Promise<JobResult>> = {
  SyncSapRelatedPartyJob: syncSapRelatedParty,
  SyncPamafixUserJob: syncPamafixUser,
  SyncNoiDrawdownJob: syncNoi,
  SyncSapSettlementJob: syncSapSettlement,
  SyncPostedInvoiceJob: syncPostedInvoice,
  InvoiceInterestGeneratorJob: () => invoiceGenerator(),
  ReminderDispatchJob: reminderDispatch,
  InterestPeriodRolloverJob: rolloverJob,
  FacilityExpiryJob: () => facilityExpiry(),
  DailyInterestAccrualJob: noop("Akrual dihitung on-the-fly dari baris periode terposting — tidak ada data yang disimpan"),
  MaterializedPositionRefreshJob: noop("Posisi dihitung dari view (v_facility_position) — tidak perlu penyegaran"),
  SyncSapExchangeRateJob: noop("Kurs SAP (TCURR) belum dipakai perhitungan — kontrak belum dikonfirmasi"),
  IntegrationLogCleanupJob: noop("Tidak ada log berumur > 12 bulan"),
};
