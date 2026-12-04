import "server-only";
import Decimal from "decimal.js";
import { db, must } from "@/lib/supabase/server";
import { getConfigs } from "@/lib/data/config";
import { resolveRate, type ResolvedRate } from "@/lib/data/rates";
import { termsInEffect, type AmendmentTerms, type Terms } from "@/lib/calc/terms";
import {
  addDays, calculate, rateBasedDate, resolveInterestBase, tenorForDays,
  type BaseMode, type CalcResult, type TxnType,
} from "@/lib/calc/engine";
import { FACILITY_COLS, TRANCHE_COLS, TXN_COLS, type Facility, type Tranche, type Txn } from "@/lib/data/cols";
import type { Session } from "@/lib/session";
import { money } from "@/lib/format";
import { facilityDrawdownLabels, type Drawdown } from "@/lib/drawdown-label";
import { chunks, pageAll } from "@/lib/data/bank-cash-load";

function acceptsTransaction(status: string, type: TxnType) {
  return status === "ACTIVE" || (status === "EXPIRED" && type !== "DRAWDOWN");
}

const D = (v: string | number | null | undefined) => new Decimal(v === "" || v === null || v === undefined ? 0 : v);

export async function getFacility(id: string): Promise<Facility | null> {
  const { data } = await db().from("v_facility_position").select(FACILITY_COLS).eq("id", id).maybeSingle();
  return (data as unknown as Facility) ?? null;
}

export async function listTranches(facilityId: string): Promise<Tranche[]> {
  const res = await db().from("v_tranche_position").select(TRANCHE_COLS).eq("facility_id", facilityId).order("tranche_no");
  return must(res, "penarikan") as unknown as Tranche[];
}

export async function drawdownLabelsFor(facilityIds: string[]): Promise<Map<string, string>> {
  const draws: (Drawdown & { facility_id: string })[] = [];
  for (const ids of chunks([...new Set(facilityIds)])) {
    draws.push(...(await pageAll<Drawdown & { facility_id: string }>(
      (from, to) => db().from("v_tranche_position").select("id, facility_id, tranche_no, disbursement_date").in("facility_id", ids).order("id").range(from, to), "penarikan",
    )));
  }
  return facilityDrawdownLabels(draws);
}

export async function listTransactions(facilityId: string): Promise<Txn[]> {
  const res = await db()
    .from("loan_transaction")
    .select(TXN_COLS)
    .eq("facility_id", facilityId)
    .eq("is_deleted", false)
    .order("line_no");
  return must(res, "transaksi") as unknown as Txn[];
}

export async function getTxn(id: string): Promise<Txn | null> {
  const { data } = await db().from("loan_transaction").select(TXN_COLS).eq("id", id).eq("is_deleted", false).maybeSingle();
  return (data as unknown as Txn) ?? null;
}

// ---------------------------------------------------------------- pratinjau & validasi

export type TxnInput = {
  facilityId: string;
  txnType: TxnType;
  trancheId?: string | null;
  disbursementDate: string;
  days: number;
  drawdownAmount?: string;
  settlementPrincipal?: string;
  isPeriodRow?: boolean;
  manualRate?: { rate: string; rateBasedDate: string } | null;
  baseOverride?: { amount: string; reason: string } | null;
  excludeTxnId?: string;
};

export type Preview = {
  ok: boolean;
  errors: string[];
  warnings: string[];
  facility?: { agreement: string; currency: string; benchmark: string; undrawn: string; available: string };
  tranche?: { no: number; outstanding: string; remainingBefore: string };
  rate?: ResolvedRate & { manual: boolean };
  base?: { amount: string; mode: BaseMode; formula: string; isPeriodRow: boolean; closes: boolean };
  marginRate?: string;
  benchmarkType?: string;
  calc?: CalcResult;
};

type AllocRow = {
  principal_amount: string;
  loan_transaction: {
    id: string; status: string; is_deleted: boolean; disbursement_date: string; due_date: string;
    is_period_row: boolean; txn_type: string; line_no: number;
  };
};

async function trancheAllocations(trancheId: string, excludeTxnId?: string) {
  const res = await db()
    .from("transaction_allocation")
    .select("principal_amount::text, loan_transaction!inner(id,status,is_deleted,disbursement_date,due_date,is_period_row,txn_type,line_no)")
    .eq("tranche_id", trancheId)
    .eq("loan_transaction.is_deleted", false)
    .neq("loan_transaction.status", "REVERSED");
  const rows = (must(res, "alokasi penarikan") as unknown as AllocRow[]).filter((r) => r.loan_transaction.id !== excludeTxnId);
  return rows;
}

/** Drawdown DRAFT/VERIFIED yang belum diposting — mengurangi sisa plafon yang tersedia. */
async function pendingDrawdowns(facilityId: string, excludeTxnId?: string): Promise<Decimal> {
  const res = await db()
    .from("loan_transaction")
    .select("id, drawdown_amount::text")
    .eq("facility_id", facilityId)
    .eq("txn_type", "DRAWDOWN")
    .in("status", ["DRAFT", "VERIFIED"])
    .eq("is_deleted", false);
  const rows = (must(res, "drawdown tertunda") as unknown as { id: string; drawdown_amount: string }[]).filter(
    (r) => r.id !== excludeTxnId,
  );
  return rows.reduce((a, r) => a.plus(D(r.drawdown_amount)), D(0));
}

async function facilityTermsOn(f: Facility, date: string): Promise<Terms> {
  const res = await db()
    .from("facility_amendment")
    .select("amendment_no, effective_from, old_plafond_amount::text, new_plafond_amount::text, old_margin_rate::text, new_margin_rate::text, old_benchmark_type, new_benchmark_type")
    .eq("facility_id", f.id);
  return termsInEffect(
    { plafond: f.plafond_amount, margin: f.margin_rate, benchmark: f.benchmark_type },
    must(res, "amandemen") as unknown as AmendmentTerms[],
    date,
  );
}

async function runningPeriodTerms(trancheId: string, periodStart: string, excludeTxnId?: string) {
  const res = await db()
    .from("loan_transaction")
    .select("id, margin_rate::text, benchmark_type")
    .eq("tranche_id", trancheId)
    .eq("disbursement_date", periodStart)
    .eq("is_period_row", true)
    .in("status", ["VERIFIED", "POSTED"])
    .eq("is_deleted", false);
  const rows = must(res, "periode berjalan") as unknown as { id: string; margin_rate: string | null; benchmark_type: string | null }[];
  const row = rows.find((r) => r.id !== excludeTxnId);
  return row?.margin_rate && row.benchmark_type ? { margin: row.margin_rate, benchmark: row.benchmark_type } : null;
}

export async function previewTransaction(input: TxnInput): Promise<Preview> {
  const errors: string[] = [];
  const warnings: string[] = [];
  const f = await getFacility(input.facilityId);
  if (!f) return { ok: false, errors: ["Fasilitas tidak ditemukan."], warnings };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.disbursementDate)) return { ok: false, errors: ["Isi tanggal disbursement."], warnings };
  if (!Number.isInteger(input.days) || input.days < 0) return { ok: false, errors: ["Days harus bilangan bulat ≥ 0."], warnings };

  const cfg = await getConfigs(["WHT_RATE_INTEREST", "RATE_TENOR_THRESHOLD_DAYS", "RATE_LOOKBACK_BUSINESS_DAYS"], input.disbursementDate);
  const threshold = Number(cfg.RATE_TENOR_THRESHOLD_DAYS);

  if (!acceptsTransaction(f.status, input.txnType)) {
    errors.push(
      input.txnType === "DRAWDOWN"
        ? `Fasilitas berstatus ${f.status}. Drawdown hanya dapat dicatat pada fasilitas Aktif.`
        : `Fasilitas berstatus ${f.status}. Transaksi hanya dapat dicatat pada fasilitas Aktif atau Kadaluarsa.`,
    );
  }
  if (input.disbursementDate < f.start_date || input.disbursementDate > f.end_date) {
    warnings.push(`Tanggal ${input.disbursementDate} di luar periode fasilitas (${f.start_date} – ${f.end_date}).`);
  }
  const periodEnd = addDays(input.disbursementDate, input.days);
  if (periodEnd > f.end_date) {
    warnings.push(`Periode berakhir ${periodEnd}, melewati akhir fasilitas ${f.end_date}. Periode tetap dapat dibentuk.`);
  }
  const terms = await facilityTermsOn(f, input.disbursementDate);

  const pending = await pendingDrawdowns(f.id, input.excludeTxnId);
  const used = D(f.plafond_amount).minus(D(f.undrawn_amount));
  const undrawn = D(terms.plafond).minus(used);
  const available = undrawn.minus(pending);
  const out: Preview = {
    ok: false, errors, warnings,
    facility: {
      agreement: f.agreement_number, currency: f.currency_code, benchmark: terms.benchmark,
      undrawn: undrawn.toFixed(4), available: available.toFixed(4),
    },
  };

  let benchmark = terms.benchmark;
  let margin = terms.margin;
  let baseCtx: Parameters<typeof resolveInterestBase>[0];
  const drawdown = D(input.drawdownAmount || 0);
  const principal = D(input.settlementPrincipal || 0);

  if (input.txnType === "DRAWDOWN") {
    if (drawdown.lte(0)) errors.push("Nilai drawdown harus lebih dari 0.");
    if (drawdown.gt(available)) {
      errors.push(
        `Penarikan ${f.currency_code} ${money(drawdown.toString())} melebihi sisa fasilitas ${f.currency_code} ${money(available.toString())}` +
          (pending.gt(0) ? ` (sudah dikurangi drawdown tertunda ${money(pending.toString())}).` : "."),
      );
    }
    baseCtx = {
      txnType: "DRAWDOWN", isPeriodRow: true, closesTranche: false, drawdownAmount: drawdown.toString(),
      settlementPrincipal: "0", outstandingAtStart: drawdown.toString(), midPeriodSettlements: [],
      override: input.baseOverride,
    };
  } else {
    if (!input.trancheId) {
      return { ...out, ok: false, errors: [...errors, "Pilih penarikan. Setiap pelunasan/bunga wajib menunjuk penarikan (AM-12)."] };
    }
    const { data: trRaw } = await db().from("v_tranche_position").select(TRANCHE_COLS).eq("id", input.trancheId).maybeSingle();
    const tr = trRaw as unknown as Tranche | null;
    if (!tr || tr.facility_id !== f.id) return { ...out, ok: false, errors: [...errors, "Penarikan tidak ditemukan pada fasilitas ini."] };
    const label = (await drawdownLabelsFor([f.id])).get(tr.id) ?? "Penarikan";
    const running = await runningPeriodTerms(tr.id, input.disbursementDate, input.excludeTxnId);
    if (running) ({ margin, benchmark } = running);

    const allocs = await trancheAllocations(tr.id, input.excludeTxnId);
    const due = periodEnd;
    const totalAllocated = allocs.reduce((a, r) => a.plus(D(r.principal_amount)), D(0));
    const remainingAll = D(tr.drawdown_amount).minus(totalAllocated);
    const remainingBefore = D(tr.drawdown_amount).minus(
      allocs.filter((r) => r.loan_transaction.due_date < due).reduce((a, r) => a.plus(D(r.principal_amount)), D(0)),
    );
    const outstandingAtStart = D(tr.drawdown_amount).minus(
      allocs.filter((r) => r.loan_transaction.disbursement_date < input.disbursementDate).reduce((a, r) => a.plus(D(r.principal_amount)), D(0)),
    );
    const mids = allocs
      .filter((r) => r.loan_transaction.disbursement_date === input.disbursementDate && !r.loan_transaction.is_period_row)
      .map((r) => ({ label: `baris ${r.loan_transaction.line_no}`, amount: r.principal_amount }));

    if (input.txnType === "SETTLEMENT") {
      if (principal.lte(0)) errors.push("Pokok pelunasan harus lebih dari 0.");
      if (principal.gt(remainingAll)) {
        errors.push(
          `Pelunasan ${f.currency_code} ${money(principal.toString())} melebihi sisa ${label} ${f.currency_code} ${money(remainingAll.toString())}.`,
        );
      }
    }
    const isPeriod = input.txnType !== "SETTLEMENT" || !!input.isPeriodRow;
    const closes = input.txnType === "SETTLEMENT" && !isPeriod && principal.gte(remainingBefore) && remainingBefore.gt(0);
    baseCtx = {
      txnType: input.txnType, isPeriodRow: isPeriod, closesTranche: closes, drawdownAmount: tr.drawdown_amount,
      settlementPrincipal: principal.toString(),
      outstandingAtStart: (closes ? remainingBefore : outstandingAtStart).toString(),
      midPeriodSettlements: closes ? [] : isPeriod ? mids : [],
      override: input.baseOverride,
    };
    out.tranche = { no: tr.tranche_no, outstanding: tr.outstanding_principal, remainingBefore: remainingBefore.toFixed(4) };
    if (isPeriod && mids.length) {
      warnings.push(`Basis dikurangi ${mids.length} pelunasan tengah periode pada ${label} (${mids.map((m) => m.label).join(", ")}).`);
    }
    if (closes) warnings.push(`Pelunasan ini menutup ${label}: basis bunga = sisa penarikan.`);
  }

  const isNumeric = (v: string) => /^-?\d*\.?\d+$/.test(v.trim());
  if (input.baseOverride && !input.baseOverride.reason) errors.push("Basis bunga manual wajib disertai alasan.");
  if (input.baseOverride?.amount && !isNumeric(input.baseOverride.amount)) errors.push("Basis bunga manual harus berupa angka.");

  // rate
  let rate: (ResolvedRate & { manual: boolean }) | null = null;
  if (input.manualRate?.rate && !isNumeric(input.manualRate.rate)) {
    errors.push("Rate manual harus berupa angka desimal, mis. 0.0533352 (gunakan titik, bukan koma).");
  } else if (input.manualRate?.rate) {
    rate = {
      rate: D(input.manualRate.rate).toString(), rateBasedDate: input.manualRate.rateBasedDate || input.disbursementDate,
      tenor: tenorForDays(input.days, threshold), requestedDate: input.disbursementDate, staleDays: 0, backfilled: false, manual: true,
    };
    if (D(input.manualRate.rate).gt("0.5")) errors.push("Rate diisi dalam bentuk desimal (mis. 0.0533352), bukan persen.");
  } else {
    const rbd = rateBasedDate(input.disbursementDate, Number(cfg.RATE_LOOKBACK_BUSINESS_DAYS));
    const r = await resolveRate(benchmark, rbd, input.days, threshold);
    if (!r) errors.push(`Rate ${benchmark} tenor ${tenorForDays(input.days, threshold)} belum tersedia pada atau sebelum ${rbd}. Input rate di Master → Reference Rate.`);
    else {
      rate = { ...r, manual: false };
      if (r.staleDays > 7) warnings.push(`Rate ${benchmark} yang ditemukan berumur ${r.staleDays} hari (tanggal ${r.rateBasedDate}). Periksa apakah rate terbaru sudah diinput.`);
    }
  }

  let base: Preview["base"];
  try {
    const b = resolveInterestBase(baseCtx);
    base = { ...b, isPeriodRow: baseCtx.isPeriodRow, closes: baseCtx.closesTranche };
  } catch (e) {
    errors.push(e instanceof Error ? e.message : String(e));
  }

  if (rate && base) {
    out.calc = calculate({
      txnType: input.txnType, disbursementDate: input.disbursementDate, days: input.days,
      drawdownAmount: drawdown.toString(), settlementPrincipal: principal.toString(),
      interestBase: base.amount, baseMode: base.mode, baseFormula: base.formula,
      benchmarkRate: rate.rate, marginRate: margin, whtRate: cfg.WHT_RATE_INTEREST,
      rateTenor: rate.tenor, rateBasedDate: rate.rateBasedDate,
    });
  }
  return { ...out, rate: rate ?? undefined, base, marginRate: margin, benchmarkType: benchmark, ok: errors.length === 0 && !!out.calc };
}

// ---------------------------------------------------------------- tulis

export type TxnMeta = {
  noticeDate?: string | null;
  sourceFlag: "MANUAL" | "AUTO_PAMAFIX" | "AUTO_SAP" | "AUTO_OTC" | "SYSTEM";
  externalRef?: string | null;
  manualReason?: string | null;
  remarks?: string | null;
  precedingTransactionId?: string | null;
};

export async function logApproval(
  s: Pick<Session, "user" | "role"> | null,
  entityType: string,
  entityId: string,
  action: string,
  from: string | null,
  to: string | null,
  notes?: string | null,
) {
  await db().from("approval_log").insert({
    entity_type: entityType, entity_id: entityId, action, from_status: from, to_status: to,
    actor_id: s?.user.id ?? null, actor_name: s?.user.full_name ?? "Sistem", actor_role: s?.role ?? "SYSTEM",
    notes: notes ?? null,
  });
}

async function nextLine(facilityId: string): Promise<number> {
  const { data } = await db().from("loan_transaction").select("line_no").eq("facility_id", facilityId).order("line_no", { ascending: false }).limit(1).maybeSingle();
  return (data?.line_no ?? 0) + 1;
}

export async function createTransaction(
  s: Pick<Session, "user" | "role"> | null,
  input: TxnInput,
  meta: TxnMeta,
): Promise<string> {
  if (meta.sourceFlag === "MANUAL" && meta.externalRef === "") meta.externalRef = null;
  if (meta.sourceFlag === "MANUAL" && !meta.externalRef && !meta.manualReason) {
    throw new Error("Input manual tanpa nomor referensi (NOI/clearing/invoice) wajib disertai alasan — mis. \"dari email notice tanggal …\".");
  }
  const p = await previewTransaction(input);
  if (!p.ok || !p.calc || !p.base || !p.rate) throw new Error(p.errors.join(" ") || "Perhitungan gagal.");
  if (meta.externalRef) {
    const { data: dup } = await db()
      .from("loan_transaction")
      .select("line_no, facility_id")
      .eq("external_ref", meta.externalRef)
      .eq("is_deleted", false)
      .maybeSingle();
    if (dup) throw new Error(`Nomor referensi ${meta.externalRef} sudah dipakai pada transaksi baris ${dup.line_no}. Satu nomor hanya untuk satu transaksi (AM-13).`);
  }
  const f = (await getFacility(input.facilityId))!;
  const line = await nextLine(f.id);
  const { data, error } = await db()
    .from("loan_transaction")
    .insert({
      facility_id: f.id,
      tranche_id: input.txnType === "DRAWDOWN" ? null : input.trancheId,
      line_no: line,
      txn_type: input.txnType,
      is_period_row: p.base.isPeriodRow,
      notice_date: meta.noticeDate || null,
      disbursement_date: input.disbursementDate,
      days: input.days,
      due_date: p.calc.dueDate,
      drawdown_amount: input.txnType === "DRAWDOWN" ? D(input.drawdownAmount).toFixed(4) : "0",
      settlement_principal: D(input.settlementPrincipal || 0).toFixed(4),
      interest_base_amount: p.base.amount,
      interest_base_mode: p.base.mode,
      interest_base_formula: p.base.formula,
      benchmark_type: p.benchmarkType,
      rate_tenor: p.rate.tenor,
      rate_based_date: p.rate.rateBasedDate,
      benchmark_rate: p.rate.rate,
      margin_rate: p.marginRate,
      effective_rate: p.calc.effectiveRate,
      interest_amount: p.calc.interest,
      wht_amount: p.calc.wht,
      total_settlement: p.calc.total,
      currency_code: f.currency_code,
      source_flag: meta.sourceFlag,
      external_ref: meta.externalRef || null,
      manual_reason: meta.manualReason || null,
      status: "DRAFT",
      calc_trace: p.calc.trace,
      remarks: meta.remarks || null,
      preceding_transaction_id: meta.precedingTransactionId ?? null,
      created_by: s?.user.id ?? null,
    })
    .select("id")
    .single();
  if (error) {
    if (error.message.includes("ux_txn_external_ref")) throw new Error(`Nomor referensi ${meta.externalRef} sudah dipakai (AM-13).`);
    throw new Error(error.message);
  }
  if (input.txnType !== "DRAWDOWN" && D(input.settlementPrincipal).gt(0)) {
    await db().from("transaction_allocation").insert({
      transaction_id: data.id, tranche_id: input.trancheId, principal_amount: D(input.settlementPrincipal).toFixed(4),
    });
  }
  await logApproval(s, "TRANSACTION", data.id, "CREATE", null, "DRAFT",
    meta.sourceFlag === "MANUAL" ? meta.manualReason || "Input manual" : `Sumber: ${meta.sourceFlag}${meta.externalRef ? " · " + meta.externalRef : ""}`);
  return data.id;
}

export async function verifyTransaction(s: Session & { role: string }, id: string) {
  const x = await getTxn(id);
  if (!x) throw new Error("Transaksi tidak ditemukan.");
  if (x.status !== "DRAFT") throw new Error(`Hanya DRAFT yang dapat diverifikasi (status: ${x.status}).`);
  // hitung ulang agar validasi limit & tranche memakai kondisi terkini
  const p = await previewTransaction({
    facilityId: x.facility_id, txnType: x.txn_type as TxnType, trancheId: x.tranche_id, disbursementDate: x.disbursement_date,
    days: x.days, drawdownAmount: x.drawdown_amount, settlementPrincipal: x.settlement_principal, isPeriodRow: x.is_period_row,
    manualRate: { rate: x.benchmark_rate ?? "", rateBasedDate: x.rate_based_date ?? "" },
    baseOverride: x.interest_base_mode === "MANUAL_OVERRIDE" ? { amount: x.interest_base_amount, reason: x.interest_base_formula ?? "" } : null,
    excludeTxnId: x.id,
  });
  if (!p.ok) throw new Error(p.errors.join(" "));
  if (!D(p.marginRate).eq(D(x.margin_rate)) || p.benchmarkType !== x.benchmark_type) {
    throw new Error("Margin atau benchmark draft ini tidak sama dengan yang berlaku pada tanggal awal periodenya. Hapus draft lalu buat ulang.");
  }
  await db().from("loan_transaction").update({
    status: "VERIFIED", verified_at: new Date().toISOString(), verified_by: s.user.id, return_note: null,
    updated_at: new Date().toISOString(), updated_by: s.user.id,
  }).eq("id", id);
  await logApproval(s, "TRANSACTION", id, "VERIFY", "DRAFT", "VERIFIED", null);
}
