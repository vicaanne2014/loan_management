import Decimal from "decimal.js";
import {
  accruedFee, feeSchedule, replayBank, type BankEvent, type BankFacility, type BankTenor, type FeeBasis, type FeeSetup,
} from "@/lib/calc/bank";

export type FacilityRow = {
  id: string;
  agreement_number: string;
  currency_code: string;
  facility_type: string;
  plafond_amount: string | number;
  start_date: string;
  end_date: string;
  margin_1m: string | number | null;
  margin_3m: string | number | null;
  margin_6m: string | number | null;
  fee_basis: string | null;
  fee_tiers: FeeSetup["tiers"];
  fee_payment_days: string[] | null;
  status: string;
  bank?: { name: string } | null;
};

export type EventRow = {
  id: string;
  seq: number;
  event_type: string;
  event_date: string;
  drawdown_id: string | null;
  amount: string | number | null;
  tenor: string | null;
  benchmark_rate: string | number | null;
  period_start: string | null;
  reverses_event_id: string | null;
};

export type FeeMonthRow = {
  month_end: string;
  period_from?: string;
  fee_basis?: string | null;
  fee_undrawn: string | number | null;
  fee_utilization: string | number | null;
  official_amount: string | number | null;
};

const norm = (v: string | number | null | undefined): string | null => (v === null || v === undefined || v === "" ? null : new Decimal(v).toFixed());

export function facilityFromRow(row: FacilityRow): { facility: BankFacility; setup: FeeSetup } {
  const margins: BankFacility["margins"] = {};
  const byTenor: [BankTenor, FacilityRow["margin_1m"]][] = [["1M", row.margin_1m], ["3M", row.margin_3m], ["6M", row.margin_6m]];
  for (const [tenor, value] of byTenor) {
    const margin = norm(value);
    if (margin !== null) margins[tenor] = margin;
  }
  return {
    facility: {
      plafond: String(row.plafond_amount), facilityType: row.facility_type as BankFacility["facilityType"], start: row.start_date, end: row.end_date, margins,
    },
    setup: { basis: (row.fee_basis ?? null) as FeeBasis | null, tiers: row.fee_tiers ?? {}, paymentDays: row.fee_payment_days ?? [] },
  };
}

function eventOf(row: EventRow): BankEvent {
  const eventId = row.id;
  const drawdownId = row.drawdown_id ?? "";
  switch (row.event_type) {
    case "DRAWDOWN":
      return { type: "DRAWDOWN", id: row.id, eventId, date: row.event_date, amount: norm(row.amount) ?? "0", tenor: row.tenor as BankTenor, benchmarkRate: norm(row.benchmark_rate) };
    case "ROLLOVER":
      return { type: "ROLLOVER", eventId, drawdownId, date: row.event_date, benchmarkRate: norm(row.benchmark_rate) };
    case "RATE":
      return { type: "RATE", eventId, drawdownId, periodStart: row.event_date, benchmarkRate: norm(row.benchmark_rate) ?? "0" };
    case "REPAYMENT":
      return { type: "REPAYMENT", eventId, drawdownId, date: row.event_date, principal: norm(row.amount) ?? "0" };
    case "INTEREST_PAYMENT":
      return { type: "INTEREST_PAYMENT", eventId, drawdownId, periodStart: row.period_start ?? "", date: row.event_date, amount: norm(row.amount) ?? "0" };
    case "REVERSAL":
      return { type: "REVERSAL", eventId, reversesId: row.reverses_event_id ?? "" };
    default:
      throw new Error(`Jenis transaksi ${row.event_type} tidak dikenal.`);
  }
}

export const eventsFromRows = (rows: EventRow[]): BankEvent[] => [...rows].sort((a, b) => a.seq - b.seq).map(eventOf);

const lastSeqOf = (rows: EventRow[]) => rows.reduce((max, r) => Math.max(max, r.seq), 0);

export function summarizeFacility(row: FacilityRow, eventRows: EventRow[], asOf: string) {
  const { facility } = facilityFromRow(row);
  const view = replayBank(facility, eventsFromRows(eventRows), asOf);
  const plafond = new Decimal(facility.plafond);
  return {
    id: row.id,
    agreementNumber: row.agreement_number,
    bank: row.bank?.name ?? "",
    currency: row.currency_code,
    facilityType: row.facility_type,
    status: row.status,
    start: row.start_date,
    end: row.end_date,
    ended: asOf > row.end_date,
    plafond: facility.plafond,
    outstanding: view.outstanding,
    undrawn: view.undrawn,
    utilizationPct: plafond.minus(view.undrawn).div(plafond).times(100).toFixed(2),
    margins: facility.margins,
  };
}

export function detailOf(row: FacilityRow, eventRows: EventRow[], asOf: string, closedThrough: string | null) {
  const { facility } = facilityFromRow(row);
  const events = eventsFromRows(eventRows);
  const reversed = new Set(eventRows.filter((e) => e.event_type === "REVERSAL").map((e) => e.reverses_event_id));
  const canRecord = row.status === "ACTIVE";
  return {
    ...summarizeFacility(row, eventRows, asOf),
    canRecord,
    lastSeq: lastSeqOf(eventRows),
    closedThrough,
    replay: replayBank(facility, events, asOf),
    events: [...eventRows]
      .sort((a, b) => a.seq - b.seq)
      .map((e) => {
        const isReversed = reversed.has(e.id);
        const locked = closedThrough !== null && e.event_date <= closedThrough;
        const reversible = canRecord && e.event_type !== "REVERSAL" && !isReversed && !locked;
        return {
          id: e.id,
          seq: e.seq,
          type: e.event_type,
          date: e.event_date,
          drawdownId: e.drawdown_id,
          periodStart: e.period_start,
          amount: norm(e.amount),
          tenor: e.tenor,
          benchmarkRate: norm(e.benchmark_rate),
          reversesId: e.reverses_event_id,
          reversed: isReversed,
          reversible,
          lockedReason: locked && !isReversed && e.event_type !== "REVERSAL" ? `Bulan sampai ${closedThrough} sudah ditutup, transaksi ini tidak bisa dikoreksi.` : null,
        };
      }),
  };
}

export function feeSheet(row: FacilityRow, eventRows: EventRow[], monthEnd: string, closed: FeeMonthRow | null) {
  const { facility, setup } = facilityFromRow(row);
  const events = eventsFromRows(eventRows);
  const accrued = accruedFee(facility, setup, events, monthEnd);
  const segments = feeSchedule(facility, setup, events, monthEnd).filter((s) => s.start >= accrued.from);
  const warnings: string[] = [];
  if (monthEnd < facility.start) warnings.push(`Bulan ${monthEnd} sebelum fasilitas mulai (${facility.start}).`);
  if (monthEnd > facility.end) warnings.push(`Bulan ${monthEnd} sesudah fasilitas berakhir (${facility.end}). Perhitungan berhenti di tanggal akhir.`);
  return { monthEnd, from: accrued.from, basis: setup.basis, accrued, segments, warnings, closed };
}

export function snapshotRow(row: FacilityRow, sheet: ReturnType<typeof feeSheet>, userId: string) {
  if (!sheet.segments.length && sheet.accrued.from !== sheet.monthEnd) throw new Error(`Bulan ${sheet.monthEnd} tidak punya segmen periode fee, tidak ada yang bisa ditutup.`);
  const { byUndrawn, byUtilization, official } = sheet.accrued;
  const basis = (row.fee_basis ?? null) as FeeBasis | null;
  if (basis && official === null) throw new Error(`Tabel tarif untuk dasar ${basis} belum lengkap, fee tidak bisa dihitung.`);
  if (!basis && (byUndrawn === null || byUtilization === null)) {
    throw new Error("Tetapkan dasar fee atau lengkapi kedua tabel tarif sebelum menutup bulan.");
  }
  return {
    facility_id: row.id,
    month_end: sheet.monthEnd,
    period_from: sheet.accrued.from,
    fee_basis: basis,
    fee_undrawn: byUndrawn,
    fee_utilization: byUtilization,
    official_amount: basis ? official : null,
    segments: sheet.segments,
    created_by: userId,
  };
}
