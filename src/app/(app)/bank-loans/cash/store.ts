import { checkAmendment, replayBank, termsAt, type BankEvent } from "@/lib/calc/bank";
import { addDays } from "@/lib/calc/engine";
import { db, must } from "@/lib/supabase/server";
import { attachAmendments, EVENT_COLS, FACILITY_COLS, FEE_COLS } from "@/lib/data/bank-cash-load";
import { parseAmendmentInput } from "@/lib/bank-cash-input";
import {
  detailOf, eventsFromRows, facilityFromRow, feeSheet, snapshotRow, summarizeFacility, versionHistory, type EventRow, type FacilityRow, type FeeMonthRow,
} from "@/lib/data/bank-cash";

const CHANGED = "Data fasilitas berubah sejak form dibuka (transaksi lain baru dicatat). Muat ulang halaman, periksa, lalu isi lagi.";
const AMENDMENT_CHANGED = "Amandemen lain baru dicatat untuk fasilitas ini. Muat ulang halaman, periksa syarat yang berlaku, lalu isi lagi.";
const isConflict = (message: string) => /duplicate|unique/i.test(message);

export async function loadFacilityRow(id: string): Promise<FacilityRow | null> {
  const res = await db().from("bank_cash_facility").select(FACILITY_COLS).eq("id", id).eq("is_deleted", false).maybeSingle();
  if (res.error) {
    if (/invalid input syntax for type uuid/i.test(res.error.message)) return null;
    throw new Error(res.error.message);
  }
  const row = res.data as unknown as FacilityRow | null;
  return row ? (await attachAmendments([row]))[0] : null;
}

const loadEventRows = async (id: string) =>
  (must(await db().from("bank_cash_event").select(EVENT_COLS).eq("facility_id", id).order("seq"), "transaksi bank") ?? []) as unknown as EventRow[];

const loadFeeMonths = async (id: string) =>
  (must(await db().from("bank_cash_fee_month").select(FEE_COLS).eq("facility_id", id).order("month_end"), "tutup bulan fee") ?? []) as unknown as FeeMonthRow[];

const closedThroughOf = (months: { month_end: string }[]) => months.reduce<string | null>((max, m) => (max === null || m.month_end > max ? m.month_end : max), null);

export async function listFacilities(asOf: string) {
  const facilities = await attachAmendments((must(await db().from("bank_cash_facility").select(FACILITY_COLS).eq("is_deleted", false).order("agreement_number"), "fasilitas bank") ?? []) as unknown as FacilityRow[]);
  if (!facilities.length) return [];
  const events = await Promise.all(facilities.map((f) => loadEventRows(f.id)));
  return facilities.map((f, i) => ({ ...summarizeFacility(f, events[i], asOf), versions: versionHistory(f) }));
}

export async function loadDetail(id: string, asOf: string) {
  const row = await loadFacilityRow(id);
  if (!row) return null;
  const [events, months] = await Promise.all([loadEventRows(id), loadFeeMonths(id)]);
  return {
    ...detailOf(row, events, asOf, closedThroughOf(months)),
    row,
    months,
    feeFor: (monthEnd: string) => feeSheet(row, events, monthEnd, months.find((m) => m.month_end === monthEnd) ?? null),
  };
}

export type EventDraftInput = BankEvent;

function referenceDate(event: BankEvent, target?: EventRow): string {
  switch (event.type) {
    case "RATE":
      return event.periodStart;
    case "REVERSAL":
      return target?.event_date ?? "";
    default:
      return event.date;
  }
}

function rowOf(facilityId: string, seq: number, event: BankEvent, userId: string, target?: EventRow): Record<string, unknown> {
  const base = { facility_id: facilityId, seq, created_by: userId };
  switch (event.type) {
    case "DRAWDOWN":
      return { ...base, id: event.id, event_type: event.type, event_date: event.date, drawdown_id: null, amount: event.amount, tenor: event.tenor, benchmark_rate: event.benchmarkRate ?? null };
    case "ROLLOVER":
      return { ...base, event_type: event.type, event_date: event.date, drawdown_id: event.drawdownId, benchmark_rate: event.benchmarkRate ?? null };
    case "RATE":
      return { ...base, event_type: event.type, event_date: event.periodStart, drawdown_id: event.drawdownId, benchmark_rate: event.benchmarkRate };
    case "REPAYMENT":
      return { ...base, event_type: event.type, event_date: event.date, drawdown_id: event.drawdownId, amount: event.principal };
    case "INTEREST_PAYMENT":
      return { ...base, event_type: event.type, event_date: event.date, drawdown_id: event.drawdownId, amount: event.amount, period_start: event.periodStart };
    case "REVERSAL":
      return { ...base, event_type: event.type, event_date: target?.event_date ?? "", reverses_event_id: event.reversesId };
  }
}

export async function writeEvent(input: { facilityId: string; event: BankEvent; seen: number; userId: string; asOf: string }) {
  const row = await loadFacilityRow(input.facilityId);
  if (!row) throw new Error("Fasilitas tidak ditemukan.");
  if (row.status !== "ACTIVE") throw new Error(`Fasilitas berstatus ${row.status}. Hanya fasilitas aktif yang menerima transaksi.`);

  const eventRows = await loadEventRows(input.facilityId);
  const lastSeq = eventRows.reduce((max, r) => Math.max(max, r.seq), 0);
  if (lastSeq !== input.seen) throw new Error(CHANGED);

  let target: EventRow | undefined;
  if (input.event.type === "REVERSAL") {
    const reversesId = input.event.reversesId;
    target = eventRows.find((r) => r.id === reversesId);
    if (!target) throw new Error("Transaksi yang akan dikoreksi tidak ditemukan.");
    if (target.event_type === "REVERSAL") throw new Error("Baris koreksi tidak bisa dikoreksi lagi. Catat transaksi yang benar sebagai transaksi baru.");
    if (eventRows.some((r) => r.reverses_event_id === target!.id)) throw new Error("Transaksi ini sudah dikoreksi.");
  }

  const closedThrough = closedThroughOf(await loadFeeMonths(input.facilityId));
  const date = referenceDate(input.event, target);
  if (closedThrough !== null && date <= closedThrough) {
    throw new Error(`Bulan sampai ${closedThrough} sudah ditutup. Transaksi bertanggal ${date} tidak bisa dicatat atau dikoreksi.`);
  }

  const { facility } = facilityFromRow(row);
  replayBank(facility, [...eventsFromRows(eventRows), input.event], input.asOf);

  const res = await db().from("bank_cash_event").insert(rowOf(input.facilityId, lastSeq + 1, input.event, input.userId, target));
  if (res.error) throw new Error(isConflict(res.error.message) ? CHANGED : res.error.message);
}

export async function closeMonth(input: { facilityId: string; monthEnd: string; userId: string; asOf: string }) {
  const row = await loadFacilityRow(input.facilityId);
  if (!row) throw new Error("Fasilitas tidak ditemukan.");
  if (row.status !== "ACTIVE" && row.status !== "CLOSED") throw new Error(`Fasilitas berstatus ${row.status}. Tutup bulan hanya untuk fasilitas aktif.`);

  const [events, months] = await Promise.all([loadEventRows(input.facilityId), loadFeeMonths(input.facilityId)]);
  const sheet = feeSheet(row, events, input.monthEnd, null);
  if (input.monthEnd >= input.asOf) throw new Error(`Bulan ${input.monthEnd} belum berakhir. Tutup bulan setelah bulan itu selesai.`);
  if (months.some((m) => m.month_end === input.monthEnd)) throw new Error(`Bulan ${input.monthEnd} sudah ditutup.`);
  const previous = addDays(`${input.monthEnd.slice(0, 7)}-01`, -1);
  if (previous >= row.start_date && !months.some((m) => m.month_end === previous)) {
    throw new Error(`Tutup bulan ${previous} dulu. Bulan harus ditutup berurutan, karena bulan yang ditutup mengunci semua transaksi sebelumnya.`);
  }

  const res = await db().from("bank_cash_fee_month").insert(snapshotRow(row, sheet, input.userId));
  if (res.error) throw new Error(isConflict(res.error.message) ? `Bulan ${input.monthEnd} sudah ditutup.` : res.error.message);
}

export async function writeAmendment(input: { facilityId: string; raw: Record<string, string | undefined>; userId: string }) {
  const row = await loadFacilityRow(input.facilityId);
  if (!row) throw new Error("Fasilitas tidak ditemukan.");
  if (row.status !== "ACTIVE") throw new Error(`Fasilitas berstatus ${row.status}. Hanya fasilitas aktif yang dapat diamandemen.`);

  const { facility } = facilityFromRow(row);
  const parsed = parseAmendmentInput({ ...input.raw, facility_id: input.facilityId }, (date) => termsAt(facility, date));
  const lastNo = (row.amendments ?? []).reduce((max, a) => Math.max(max, a.amendment_no), 0);
  if (parsed.seen !== lastNo) throw new Error(AMENDMENT_CHANGED);

  const closedThrough = closedThroughOf(await loadFeeMonths(input.facilityId));
  if (closedThrough !== null && parsed.version.from <= closedThrough) {
    throw new Error(`Bulan sampai ${closedThrough} sudah ditutup. Tanggal berlaku harus sesudah ${closedThrough}.`);
  }

  checkAmendment(facility, eventsFromRows(await loadEventRows(input.facilityId)), parsed.version);

  const v = parsed.version;
  const res = await db().from("bank_cash_amendment").insert({
    facility_id: input.facilityId,
    amendment_no: lastNo + 1,
    effective_from: v.from,
    amendment_types: parsed.types,
    new_plafond: v.plafond ?? null,
    new_end_date: v.end ?? null,
    new_margin_1m: v.margins?.["1M"] ?? null,
    new_margin_3m: v.margins?.["3M"] ?? null,
    new_margin_6m: v.margins?.["6M"] ?? null,
    borrowing_approval_ok: parsed.borrowingOk,
    boc_approval_ok: parsed.bocOk,
    notes: parsed.notes,
    created_by: input.userId,
  });
  if (res.error) throw new Error(isConflict(res.error.message) ? AMENDMENT_CHANGED : res.error.message);
}
