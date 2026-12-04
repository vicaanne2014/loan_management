"use server";

import Decimal from "decimal.js";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/supabase/server";
import { requirePermission } from "@/lib/session";
import { act, errMsg, num, str, type FormState } from "@/lib/action";
import { discardAttachment, storeAttachment } from "@/lib/attachments";
import { allOrNothing, assertSaved } from "@/lib/undo";
import { createTransaction, getFacility, getTxn, listTranches, logApproval, verifyTransaction, type TxnInput } from "@/lib/data/txn";
import { rolloverTranche, runJob } from "@/lib/jobs";
import { readXlsx } from "@/lib/excel";
import type { TxnType } from "@/lib/calc/engine";
import { money } from "@/lib/format";
import { drawdownMessage } from "@/lib/drawdown-label";

const D = (v: string) => new Decimal(v || 0);
const pctToDec = (v: string) => (v ? new Decimal(v).div(100).toString() : "");

// ================================================================ LAMPIRAN

export type Staged = { id?: string; file_name?: string; file_size?: number; error?: string };

/** Unggah lampiran ke area staging wizard (sebelum fasilitas dibuat). */
export async function stageAttachment(fd: FormData): Promise<Staged> {
  const s = await requirePermission("facility.write");
  try {
    const key = str(fd, "draftKey");
    if (!/^[0-9a-f-]{36}$/.test(key)) throw new Error("Sesi wizard tidak valid. Muat ulang halaman.");
    const r = await storeAttachment({ file: fd.get("file") as File, entityType: "STAGING", entityId: key, category: str(fd, "category"), userId: s.user.id });
    return r;
  } catch (e) {
    return { error: errMsg(e) };
  }
}

export async function uploadDocument(fd: FormData) {
  const s = await requirePermission("facility.write");
  const back = str(fd, "back");
  await act(back, async () => {
    const r = await storeAttachment({
      file: fd.get("file") as File, entityType: str(fd, "entityType"), entityId: str(fd, "entityId"),
      category: str(fd, "category") || "SUPPORTING", userId: s.user.id,
    });
    return `Berkas ${r.file_name} diunggah.`;
  });
}

export async function deleteAttachment(fd: FormData) {
  const s = await requirePermission("facility.write");
  await act(str(fd, "back"), async () => {
    const { data: a } = await db().from("attachment").select("is_locked, file_name").eq("id", str(fd, "id")).single();
    if (a?.is_locked) throw new Error(`Lampiran ${a.file_name} terkunci — lampiran persetujuan dikunci setelah fasilitas aktif (AC-G07).`);
    await db().from("attachment").update({ is_deleted: true }).eq("id", str(fd, "id"));
    await db().from("audit_log").insert({ entity_type: "attachment", entity_id: str(fd, "id"), action: "SOFT_DELETE", actor_id: s.user.id, actor_name: s.user.full_name, changes: { file_name: a?.file_name } });
    return "Lampiran dihapus (soft delete).";
  });
}

// ================================================================ FASILITAS

type FacilityFields = {
  agreement_number: string; related_party_id: string; facility_type: string; currency_code: string;
  plafond_amount: string; start_date: string; end_date: string; benchmark_type: string; margin_rate: string;
  interest_period_months: number; notes: string | null;
};

async function readFacilityFields(fd: FormData): Promise<FacilityFields> {
  const f: FacilityFields = {
    agreement_number: str(fd, "agreement_number"), related_party_id: str(fd, "related_party_id"),
    facility_type: str(fd, "facility_type"), currency_code: str(fd, "currency_code"),
    plafond_amount: num(fd, "plafond_amount"), start_date: str(fd, "start_date"), end_date: str(fd, "end_date"),
    benchmark_type: str(fd, "benchmark_type"), margin_rate: pctToDec(num(fd, "margin_pct")),
    interest_period_months: Number(str(fd, "interest_period_months") || 3), notes: str(fd, "notes") || null,
  };
  if (!f.agreement_number) throw new Error("Nomor perjanjian wajib diisi.");
  if (!f.related_party_id) throw new Error("Pilih related party.");
  if (!["REVOLVING", "TERM_LOAN"].includes(f.facility_type)) throw new Error("Pilih jenis fasilitas.");
  if (!["USD", "IDR"].includes(f.currency_code)) throw new Error("Pilih mata uang.");
  if (!f.plafond_amount || D(f.plafond_amount).lte(0)) throw new Error("Plafon harus lebih dari 0.");
  if (!f.start_date || !f.end_date || f.end_date <= f.start_date) throw new Error("Tanggal akhir harus setelah tanggal mulai.");
  if (f.benchmark_type === "LIBOR") throw new Error("LIBOR tidak dipakai lagi. Pilih benchmark Term SOFR atau INDONIA.");
  if (!f.margin_rate) throw new Error("Isi margin rate (dalam persen, mis. 1.50).");
  if (D(f.margin_rate).gt("0.2")) throw new Error("Margin rate tampak terlalu besar — isi dalam persen, mis. 1.50 untuk 1,50%.");
  if (f.currency_code === "IDR" && f.benchmark_type === "TERM_SOFR") throw new Error("Fasilitas IDR memakai benchmark INDONIA, bukan Term SOFR.");
  if (f.currency_code === "USD" && f.benchmark_type === "INDONIA") throw new Error("Fasilitas USD memakai Term SOFR, bukan INDONIA.");
  const { data: party } = await db().from("related_party").select("is_active, segment, party_type").eq("id", f.related_party_id).single();
  if (!party?.is_active) throw new Error("Related party tidak aktif.");
  if (!party.segment || !party.party_type) throw new Error("Lengkapi segmen & tipe related party lebih dulu (Master → Related Party).");
  return f;
}

export async function createFacility(_: FormState, fd: FormData): Promise<FormState> {
  const s = await requirePermission("facility.write");
  let newId = "";
  try {
    const key = str(fd, "draftKey");
    // Gate dipaksakan di SERVER (AC-G05), bukan hanya disembunyikan di UI
    const { data: staged } = await db().from("attachment").select("id, category").eq("entity_type", "STAGING").eq("entity_id", key).eq("is_deleted", false);
    const has = (c: string) => (staged ?? []).some((a) => a.category === c);
    if (fd.get("borrowing_ok") !== "on" || !has("BORROWING_APPROVAL")) throw new Error("Langkah 1 belum lengkap: centang Borrowing Approval dan lampirkan dokumennya.");
    if (fd.get("boc_ok") !== "on" || !has("BOC_APPROVAL") || fd.get("policy_ack") !== "on") throw new Error("Langkah 2 belum lengkap: centang BoC Approval, akui kebijakan AD PAMA, dan lampirkan dokumennya.");
    const f = await readFacilityFields(fd);
    const activate = str(fd, "intent") === "activate";
    if (activate && !has("AGREEMENT")) throw new Error("Lampirkan dokumen perjanjian sebelum mengaktifkan fasilitas (atau simpan sebagai draft).");
    const { data: dup } = await db().from("loan_facility").select("id").eq("agreement_number", f.agreement_number).eq("is_deleted", false).maybeSingle();
    if (dup) throw new Error(`Nomor perjanjian ${f.agreement_number} sudah dipakai.`);

    const fac = await allOrNothing(async (onFailure) => {
      const { data: created, error } = await db().from("loan_facility").insert({
        ...f, initial_plafond_amount: f.plafond_amount, initial_end_date: f.end_date, initial_margin_rate: f.margin_rate,
        status: activate ? "ACTIVE" : "DRAFT", created_by: s.user.id,
      }).select("id").single();
      if (error) throw new Error(error.message);
      onFailure(() => db().from("loan_facility").delete().eq("id", created.id));
      const now = new Date().toISOString();
      assertSaved(await db().from("facility_approval").insert([
        { facility_id: created.id, gate_type: "BORROWING", is_fulfilled: true, policy_ack: false, fulfilled_by: s.user.id, fulfilled_at: now, notes: str(fd, "borrowing_note") || null },
        { facility_id: created.id, gate_type: "BOC", is_fulfilled: true, policy_ack: true, fulfilled_by: s.user.id, fulfilled_at: now, notes: str(fd, "boc_note") || null },
      ]));
      onFailure(() => db().from("facility_approval").delete().eq("facility_id", created.id));
      for (const a of staged ?? []) {
        assertSaved(await db().from("attachment").update({
          entity_type: a.category === "AGREEMENT" || a.category === "SUPPORTING" ? "FACILITY" : "FACILITY_APPROVAL",
          entity_id: created.id, is_locked: activate && a.category !== "SUPPORTING",
        }).eq("id", a.id));
        onFailure(() => db().from("attachment").update({ entity_type: "STAGING", entity_id: key, is_locked: false }).eq("id", a.id));
      }
      return created;
    });
    newId = fac.id;
    await logApproval(s, "FACILITY", fac.id, "GATE_BORROWING", null, "FULFILLED", str(fd, "borrowing_note") || "Borrowing Approval terlampir");
    await logApproval(s, "FACILITY", fac.id, "GATE_BOC", null, "FULFILLED", (str(fd, "boc_note") || "BoC Approval terlampir") + " · dialog AD PAMA diakui");
    await logApproval(s, "FACILITY", fac.id, activate ? "ACTIVATE" : "CREATE", null, activate ? "ACTIVE" : "DRAFT",
      activate ? "Kedua gate terpenuhi — fasilitas langsung aktif (tanpa workflow persetujuan, OQ-22)" : "Disimpan sebagai draft");
  } catch (e) {
    return { error: errMsg(e) };
  }
  revalidatePath("/intercompany");
  redirect(`/intercompany/facilities/${newId}?ok=${encodeURIComponent("Fasilitas tersimpan.")}`);
}

export async function updateFacilityDraft(fd: FormData) {
  const s = await requirePermission("facility.write");
  const id = str(fd, "id");
  await act(`/intercompany/facilities/${id}/edit`, async () => {
    const cur = await getFacility(id);
    if (!cur || cur.status !== "DRAFT") throw new Error("Hanya fasilitas DRAFT yang dapat diubah langsung. Fasilitas aktif diubah lewat Amandemen.");
    const f = await readFacilityFields(fd);
    const { error } = await db().from("loan_facility").update({
      ...f, initial_plafond_amount: f.plafond_amount, initial_end_date: f.end_date, initial_margin_rate: f.margin_rate,
      updated_at: new Date().toISOString(), updated_by: s.user.id,
    }).eq("id", id);
    if (error) throw new Error(error.message.includes("ux_facility_agreement") ? "Nomor perjanjian sudah dipakai." : error.message);
    return "Detail fasilitas draft disimpan.";
  });
}

/** Gate untuk fasilitas DRAFT yang dibuat sebelum kedua gate lengkap (mis. hasil migrasi). */
export async function fulfillGate(fd: FormData) {
  const s = await requirePermission("facility.write");
  const id = str(fd, "facilityId");
  const gate = str(fd, "gate");
  await act(`/intercompany/facilities/${id}?tab=persetujuan`, async () => {
    const f = await getFacility(id);
    if (!f || f.status !== "DRAFT") throw new Error("Gate hanya dapat diisi pada fasilitas DRAFT.");
    if (fd.get("confirm") !== "on") throw new Error("Centang pernyataan bahwa persetujuan sudah dipenuhi.");
    if (gate === "BOC") {
      const { data: b } = await db().from("facility_approval").select("is_fulfilled").eq("facility_id", id).eq("gate_type", "BORROWING").is("amendment_id", null).maybeSingle();
      if (!b?.is_fulfilled) throw new Error("Langkah 2 terkunci: penuhi Borrowing Approval lebih dulu (AC-G01).");
      if (fd.get("policy_ack") !== "on") throw new Error("Akui kebijakan Anggaran Dasar PAMA pada dialog BoC.");
    }
    const file = fd.get("file") as File;
    await storeAttachment({ file, entityType: "FACILITY_APPROVAL", entityId: id, category: gate === "BOC" ? "BOC_APPROVAL" : "BORROWING_APPROVAL", userId: s.user.id });
    const now = new Date().toISOString();
    const { data: ex } = await db().from("facility_approval").select("id").eq("facility_id", id).eq("gate_type", gate).is("amendment_id", null).maybeSingle();
    const payload = { is_fulfilled: true, policy_ack: gate === "BOC", fulfilled_by: s.user.id, fulfilled_at: now, notes: str(fd, "reason") || null };
    if (ex) await db().from("facility_approval").update(payload).eq("id", ex.id);
    else await db().from("facility_approval").insert({ facility_id: id, gate_type: gate, ...payload });
    await logApproval(s, "FACILITY", id, `GATE_${gate}`, null, "FULFILLED", (str(fd, "reason") || `${gate} Approval terlampir`) + (gate === "BOC" ? " · dialog AD PAMA diakui" : ""));
    return `${gate === "BOC" ? "BoC" : "Borrowing"} Approval tercatat.`;
  });
}

export async function activateFacility(fd: FormData) {
  const s = await requirePermission("facility.write");
  const id = str(fd, "id");
  await act(`/intercompany/facilities/${id}`, async () => {
    const f = await getFacility(id);
    if (!f || f.status !== "DRAFT") throw new Error("Hanya fasilitas DRAFT yang dapat diaktifkan.");
    const { data: gates } = await db().from("facility_approval").select("gate_type, is_fulfilled").eq("facility_id", id).is("amendment_id", null);
    for (const g of ["BORROWING", "BOC"]) {
      if (!gates?.find((x) => x.gate_type === g && x.is_fulfilled)) throw new Error(`${g === "BOC" ? "BoC" : "Borrowing"} Approval belum terpenuhi — fasilitas tidak dapat diaktifkan.`);
    }
    const { count } = await db().from("attachment").select("id", { count: "exact", head: true }).eq("entity_id", id).eq("category", "AGREEMENT").eq("is_deleted", false);
    if (!count) throw new Error("Lampirkan dokumen perjanjian (Attachment Agreement wajib) sebelum mengaktifkan.");
    await db().from("loan_facility").update({ status: "ACTIVE", updated_at: new Date().toISOString(), updated_by: s.user.id }).eq("id", id);
    await db().from("attachment").update({ is_locked: true }).eq("entity_id", id).in("category", ["BORROWING_APPROVAL", "BOC_APPROVAL", "AGREEMENT"]);
    await logApproval(s, "FACILITY", id, "ACTIVATE", "DRAFT", "ACTIVE", "Kedua gate terpenuhi & perjanjian terlampir");
    return "Fasilitas aktif. Lampiran persetujuan kini terkunci.";
  });
}

export async function cancelFacility(fd: FormData) {
  const s = await requirePermission("facility.write");
  const id = str(fd, "id");
  await act(`/intercompany/facilities/${id}`, async () => {
    const f = await getFacility(id);
    if (!f || f.status !== "DRAFT") throw new Error("Fasilitas aktif tidak dapat dihapus (AM-5). Tutup fasilitas bila outstanding sudah nol.");
    await db().from("loan_facility").update({ status: "CANCELLED", updated_at: new Date().toISOString(), updated_by: s.user.id }).eq("id", id);
    await logApproval(s, "FACILITY", id, "CANCEL", "DRAFT", "CANCELLED", str(fd, "reason"));
    return "Draft fasilitas dibatalkan (soft delete).";
  });
}

export async function closeFacility(fd: FormData) {
  const s = await requirePermission("facility.approve");
  const id = str(fd, "id");
  await act(`/intercompany/facilities/${id}`, async () => {
    const f = await getFacility(id);
    if (!f || !["ACTIVE", "EXPIRED"].includes(f.status)) throw new Error("Hanya fasilitas aktif/kadaluarsa yang dapat ditutup.");
    if (!D(f.outstanding_amount).isZero()) throw new Error(`Outstanding masih ${f.currency_code} ${money(f.outstanding_amount)}. Fasilitas hanya dapat ditutup bila outstanding nol.`);
    await db().from("loan_facility").update({ status: "CLOSED", updated_at: new Date().toISOString(), updated_by: s.user.id }).eq("id", id);
    await logApproval(s, "FACILITY", id, "CLOSE", f.status, "CLOSED", str(fd, "reason") || null);
    return "Fasilitas ditutup.";
  });
}

// ================================================================ AMANDEMEN

export async function createAmendment(_: FormState, fd: FormData): Promise<FormState> {
  const s = await requirePermission("facility.write");
  const id = str(fd, "facilityId");
  try {
    const f = await getFacility(id);
    if (!f || f.status !== "ACTIVE") throw new Error("Amandemen hanya untuk fasilitas aktif.");
    const type = str(fd, "amendment_type");
    const aDate = str(fd, "amendment_date");
    const eff = str(fd, "effective_from") || aDate;
    if (!aDate) throw new Error("Isi tanggal amandemen.");
    if (aDate < f.start_date) throw new Error("Tanggal amandemen tidak boleh sebelum periode fasilitas (VR-AM1).");
    const needsGate = type === "TENOR" || type === "AMOUNT";
    const row: Record<string, unknown> = {
      facility_id: id, amendment_no: f.current_amendment_no + 1, amendment_type: type, amendment_date: aDate,
      effective_from: eff, narrative: str(fd, "narrative") || null, created_by: s.user.id,
    };
    const upd: Record<string, unknown> = {};
    if (type === "AMOUNT") {
      const nv = num(fd, "new_plafond");
      if (!nv || D(nv).lte(0)) throw new Error("Isi plafon baru.");
      if (D(nv).eq(f.plafond_amount)) throw new Error("Nilai baru sama dengan nilai saat ini (VR-AM4).");
      if (D(nv).lt(f.outstanding_amount) && fd.get("confirm_below") !== "on") {
        throw new Error(`Plafon baru ${money(nv)} lebih kecil dari outstanding ${money(f.outstanding_amount)} (VR-11). Centang konfirmasi bila memang disengaja.`);
      }
      Object.assign(row, { old_plafond_amount: f.plafond_amount, new_plafond_amount: nv });
      upd.plafond_amount = nv;
    } else if (type === "TENOR") {
      const nd = str(fd, "new_end_date");
      if (!nd || nd <= f.end_date) throw new Error("Tanggal akhir baru harus setelah tanggal akhir saat ini (VR-AM2).");
      Object.assign(row, { old_end_date: f.end_date, new_end_date: nd });
      upd.end_date = nd;
    } else if (type === "MARGIN_RATE") {
      const nm = pctToDec(num(fd, "new_margin_pct"));
      if (!nm) throw new Error("Isi margin baru (persen).");
      if (D(nm).eq(f.margin_rate)) throw new Error("Nilai baru sama dengan nilai saat ini (VR-AM4).");
      Object.assign(row, { old_margin_rate: f.margin_rate, new_margin_rate: nm });
      upd.margin_rate = nm;
    } else if (type === "BENCHMARK") {
      const nb = str(fd, "new_benchmark");
      if (!nb || nb === f.benchmark_type) throw new Error("Pilih benchmark baru yang berbeda.");
      if (nb === "LIBOR") throw new Error("LIBOR tidak dipakai lagi. Pilih benchmark Term SOFR atau INDONIA.");
      Object.assign(row, { old_benchmark_type: f.benchmark_type, new_benchmark_type: nb });
      upd.benchmark_type = nb;
    } else if (type === "OTHER") {
      if (!row.narrative) throw new Error("Amandemen lain-lain wajib berisi narasi.");
    } else throw new Error("Pilih jenis amandemen.");

    const previous = await db().from("facility_amendment").select("effective_from")
      .eq("facility_id", id).eq("amendment_type", type).order("effective_from", { ascending: false }).limit(1).maybeSingle();
    assertSaved(previous);
    if (previous.data && eff < previous.data.effective_from) {
      throw new Error(`Tanggal berlaku ${eff} lebih awal dari amandemen sejenis sebelumnya (${previous.data.effective_from}).`);
    }

    const files = { agreement: fd.get("file_amendment") as File, borrowing: fd.get("file_borrowing") as File, boc: fd.get("file_boc") as File };
    if (!files.agreement?.size) throw new Error("Lampirkan dokumen amandemen.");
    if (needsGate) {
      if (fd.get("borrowing_ok") !== "on" || !files.borrowing?.size) throw new Error("Amandemen tenor/amount memerlukan Borrowing Approval + lampiran (VR-AM3).");
      if (fd.get("boc_ok") !== "on" || !files.boc?.size || fd.get("policy_ack") !== "on") throw new Error("Amandemen tenor/amount memerlukan BoC Approval + lampiran + pengakuan kebijakan AD PAMA (VR-AM3).");
    }
    await allOrNothing(async (onFailure) => {
      const { data: am, error } = await db().from("facility_amendment").insert(row).select("id").single();
      if (error) throw new Error(error.message);
      onFailure(() => db().from("facility_amendment").delete().eq("id", am.id));
      const attach = async (file: File, entityType: string, entityId: string, category: string) => {
        const saved = await storeAttachment({ file, entityType, entityId, category, userId: s.user.id });
        onFailure(() => discardAttachment(saved));
      };
      await attach(files.agreement, "AMENDMENT", am.id, "AMENDMENT");
      if (needsGate) {
        await attach(files.borrowing, "AMENDMENT", am.id, "BORROWING_APPROVAL");
        await attach(files.boc, "AMENDMENT", am.id, "BOC_APPROVAL");
        const now = new Date().toISOString();
        assertSaved(await db().from("facility_approval").insert([
          { facility_id: id, amendment_id: am.id, gate_type: "BORROWING", is_fulfilled: true, policy_ack: false, fulfilled_by: s.user.id, fulfilled_at: now },
          { facility_id: id, amendment_id: am.id, gate_type: "BOC", is_fulfilled: true, policy_ack: true, fulfilled_by: s.user.id, fulfilled_at: now },
        ]));
        onFailure(() => db().from("facility_approval").delete().eq("amendment_id", am.id));
      }
      assertSaved(await db().from("loan_facility").update({ ...upd, current_amendment_no: row.amendment_no, updated_at: new Date().toISOString(), updated_by: s.user.id }).eq("id", id));
    });
    if (needsGate) {
      await logApproval(s, "FACILITY", id, "GATE_BORROWING", null, "FULFILLED", `Amandemen ke-${row.amendment_no}`);
      await logApproval(s, "FACILITY", id, "GATE_BOC", null, "FULFILLED", `Amandemen ke-${row.amendment_no} · dialog AD PAMA diakui`);
    }
    await logApproval(s, "FACILITY", id, "AMEND", null, `AMENDMENT_${row.amendment_no}`, `${type}: ${row.narrative ?? ""}`);
  } catch (e) {
    return { error: errMsg(e) };
  }
  revalidatePath("/intercompany");
  redirect(`/intercompany/facilities/${id}?tab=riwayat&ok=${encodeURIComponent("Amandemen tercatat. Transaksi baru memakai nilai baru; transaksi lama tidak berubah.")}`);
}

// ================================================================ TRANSAKSI

export async function createTxnAction(_: FormState, fd: FormData): Promise<FormState> {
  const s = await requirePermission("transaction.write");
  const facilityId = str(fd, "facilityId");
  let id = "";
  try {
    const manualRate = fd.get("rate_mode") === "manual" ? { rate: num(fd, "manual_rate"), rateBasedDate: str(fd, "manual_rate_date") } : null;
    const baseOverride = fd.get("base_override_on") === "on" ? { amount: num(fd, "base_override"), reason: str(fd, "base_override_reason") } : null;
    const input: TxnInput = {
      facilityId, txnType: str(fd, "txn_type") as TxnType, trancheId: str(fd, "tranche_id") || null,
      disbursementDate: str(fd, "disbursement_date"), days: Number(str(fd, "days")),
      drawdownAmount: num(fd, "drawdown_amount"), settlementPrincipal: num(fd, "settlement_principal"),
      isPeriodRow: fd.get("is_period_row") === "on", manualRate, baseOverride,
    };
    const src = str(fd, "source_flag") as "MANUAL" | "AUTO_PAMAFIX" | "AUTO_SAP";
    id = await createTransaction(s, input, {
      noticeDate: str(fd, "notice_date") || null, sourceFlag: src || "MANUAL",
      externalRef: str(fd, "external_ref") || null, manualReason: str(fd, "manual_reason") || null, remarks: str(fd, "remarks") || null,
    });
  } catch (e) {
    return { error: errMsg(e) };
  }
  revalidatePath(`/intercompany/facilities/${facilityId}`);
  redirect(`/intercompany/facilities/${facilityId}/transactions/${id}?ok=${encodeURIComponent("Transaksi tersimpan sebagai DRAFT. Periksa lalu verifikasi.")}`);
}

const txnBack = (fd: FormData) => `/intercompany/facilities/${str(fd, "facilityId")}/transactions/${str(fd, "id")}`;

export async function verifyTxn(fd: FormData) {
  const s = await requirePermission("transaction.write");
  await act(txnBack(fd), async () => {
    await verifyTransaction(s, str(fd, "id"));
    return "Transaksi diverifikasi — menunggu posting Treasury Manager.";
  });
}

/** Revise with notes: VERIFIED → DRAFT, catatan wajib (Treasury Manager). */
export async function returnTxn(fd: FormData) {
  const s = await requirePermission("transaction.post");
  await act(txnBack(fd), async () => {
    const x = await getTxn(str(fd, "id"));
    if (!x || x.status !== "VERIFIED") throw new Error("Hanya transaksi VERIFIED yang dapat dikembalikan.");
    const note = str(fd, "reason");
    if (!note) throw new Error("Catatan revisi wajib diisi.");
    await db().from("loan_transaction").update({ status: "DRAFT", return_note: note, updated_at: new Date().toISOString(), updated_by: s.user.id }).eq("id", x.id);
    await logApproval(s, "TRANSACTION", x.id, "RETURN", "VERIFIED", "DRAFT", note);
    return "Transaksi dikembalikan ke Treasury Admin dengan catatan.";
  });
}

export async function postTxn(fd: FormData) {
  const s = await requirePermission("transaction.post");
  await act(txnBack(fd), async () => {
    const { error } = await db().rpc("fn_post_transaction", { p_txn: str(fd, "id"), p_actor: s.user.id, p_role: s.role, p_notes: str(fd, "reason") || null });
    if (error) throw new Error(error.message);
    return "Transaksi diposting. Angka kini final — koreksi hanya lewat reversal.";
  });
}

export async function reverseTxn(fd: FormData) {
  const s = await requirePermission("transaction.post");
  await act(txnBack(fd), async () => {
    const { error } = await db().rpc("fn_reverse_transaction", { p_txn: str(fd, "id"), p_actor: s.user.id, p_role: s.role, p_reason: str(fd, "reason") });
    if (error) throw new Error(drawdownMessage(error.message, await listTranches(str(fd, "facilityId"))));
    return "Reversal dibuat: baris asli REVERSED, baris pembalik POSTED. Riwayat tetap lengkap.";
  });
}

export async function deleteDraftTxn(fd: FormData) {
  const s = await requirePermission("transaction.write");
  const facilityId = str(fd, "facilityId");
  await act(`/intercompany/facilities/${facilityId}?tab=kertas-kerja`, async () => {
    const x = await getTxn(str(fd, "id"));
    if (!x) throw new Error("Transaksi tidak ditemukan.");
    if (x.status !== "DRAFT") throw new Error("Hanya DRAFT yang dapat dihapus. Transaksi terposting dikoreksi lewat reversal (AM-7).");
    await db().from("loan_transaction").update({ is_deleted: true, updated_at: new Date().toISOString(), updated_by: s.user.id }).eq("id", x.id);
    await logApproval(s, "TRANSACTION", x.id, "DELETE_DRAFT", "DRAFT", null, str(fd, "reason") || null);
    return `Draft baris ${x.line_no} dihapus (soft delete).`;
  });
}

export async function rolloverAction(fd: FormData) {
  const s = await requirePermission("transaction.write");
  await act(`/intercompany/facilities/${str(fd, "facilityId")}?tab=kertas-kerja`, async () => rolloverTranche(s, str(fd, "trancheId")));
}

export async function syncNoiAction(fd: FormData) {
  const s = await requirePermission("transaction.write");
  await act(str(fd, "back") || "/intercompany/facilities", async () => `PamaFix PTP: ${await runJob("SyncNoiDrawdownJob", s)}`);
}

export async function syncClearingAction(fd: FormData) {
  const s = await requirePermission("transaction.write");
  await act(str(fd, "back") || "/intercompany/facilities", async () => `SAP FI/GL: ${await runJob("SyncSapSettlementJob", s)}`);
}

export async function syncOtcAction(fd: FormData) {
  const s = await requirePermission("transaction.read");
  await act(str(fd, "back") || "/monitoring/invoice-queue", async () => `PamaFix OTC: ${await runJob("SyncPostedInvoiceJob", s)}`);
}

// ================================================================ DI LUAR PAMA

export async function saveExternal(fd: FormData) {
  const s = await requirePermission("facility.write");
  await act("/intercompany/external", async () => {
    const row = {
      lender_name: str(fd, "lender_name"), borrower_name: str(fd, "borrower_name"), agreement_number: str(fd, "agreement_number"),
      currency_code: str(fd, "currency_code") || "USD", plafond_amount: num(fd, "plafond_amount"), outstanding_amount: num(fd, "outstanding_amount") || "0",
      start_date: str(fd, "start_date") || null, end_date: str(fd, "end_date") || null,
      margin_rate: num(fd, "margin_pct") ? pctToDec(num(fd, "margin_pct")) : null, as_of_date: str(fd, "as_of_date"), source: "MANUAL",
    };
    if (!row.lender_name || !row.borrower_name || !row.agreement_number || !row.plafond_amount || !row.as_of_date) throw new Error("Lender, borrower, agreement, plafon, dan tanggal posisi wajib diisi.");
    if (D(row.outstanding_amount).gt(row.plafond_amount)) throw new Error("Outstanding melebihi plafon.");
    const { data: ex } = await db().from("external_facility").select("id").eq("lender_name", row.lender_name).eq("borrower_name", row.borrower_name).eq("agreement_number", row.agreement_number).eq("is_deleted", false).maybeSingle();
    if (ex) await db().from("external_facility").update({ ...row, updated_at: new Date().toISOString(), updated_by: s.user.id }).eq("id", ex.id);
    else await db().from("external_facility").insert({ ...row, created_by: s.user.id });
    return ex ? "Posisi fasilitas diperbarui." : "Fasilitas di luar PAMA ditambahkan.";
  });
}

export async function deleteExternal(fd: FormData) {
  const s = await requirePermission("facility.write");
  await act("/intercompany/external", async () => {
    await db().from("external_facility").update({ is_deleted: true, updated_at: new Date().toISOString(), updated_by: s.user.id }).eq("id", str(fd, "id"));
    return "Fasilitas dihapus (soft delete).";
  });
}

export type ExtUpload = (NonNullable<FormState> & { rows?: { row: number; ok: boolean; note: string; data: Record<string, string> }[] }) | undefined;

export async function previewExternalUpload(_: ExtUpload, fd: FormData): Promise<ExtUpload> {
  await requirePermission("facility.write");
  const file = fd.get("file");
  if (!(file instanceof File) || !file.size) return { error: "Pilih berkas." };
  try {
    const { rows } = await readXlsx(file, ["Lender", "Borrower", "Nomor Agreement", "Plafon", "Outstanding", "Tanggal Posisi"]);
    return {
      rows: rows.map((r) => {
        const notes: string[] = [];
        if (!r["Lender"] || !r["Borrower"] || !r["Nomor Agreement"]) notes.push("Lender/Borrower/Agreement wajib");
        if (isNaN(Number(r["Plafon"])) || Number(r["Plafon"]) <= 0) notes.push("Plafon harus angka > 0");
        if (isNaN(Number(r["Outstanding"]))) notes.push("Outstanding harus angka");
        else if (Number(r["Outstanding"]) > Number(r["Plafon"])) notes.push("Outstanding melebihi plafon");
        if (!/^\d{4}-\d{2}-\d{2}/.test(r["Tanggal Posisi"] ?? "")) notes.push("Tanggal posisi format YYYY-MM-DD");
        return { row: Number(r.__row), ok: notes.length === 0, note: notes.join("; ") || "—", data: r };
      }),
    };
  } catch (e) {
    return { error: errMsg(e) };
  }
}

export async function commitExternalUpload(fd: FormData) {
  const s = await requirePermission("facility.write");
  await act("/intercompany/external", async () => {
    const rows = JSON.parse(str(fd, "payload") || "[]") as Record<string, string>[];
    let n = 0;
    for (const r of rows) {
      const row = {
        lender_name: r["Lender"], borrower_name: r["Borrower"], agreement_number: r["Nomor Agreement"], currency_code: r["Mata Uang"] || "USD",
        plafond_amount: r["Plafon"], outstanding_amount: r["Outstanding"], start_date: r["Tanggal Mulai"] || null, end_date: r["Tanggal Akhir"] || null,
        margin_rate: r["Margin (%)"] ? pctToDec(r["Margin (%)"]) : null, as_of_date: r["Tanggal Posisi"].slice(0, 10), source: "UPLOAD",
      };
      const { data: ex } = await db().from("external_facility").select("id").eq("lender_name", row.lender_name).eq("borrower_name", row.borrower_name).eq("agreement_number", row.agreement_number).eq("is_deleted", false).maybeSingle();
      // unggahan baru MENIMPA posisi agreement yang sama
      if (ex) await db().from("external_facility").update({ ...row, updated_at: new Date().toISOString(), updated_by: s.user.id }).eq("id", ex.id);
      else await db().from("external_facility").insert({ ...row, created_by: s.user.id });
      n++;
    }
    return `${n} posisi fasilitas di luar PAMA tersimpan.`;
  });
}
