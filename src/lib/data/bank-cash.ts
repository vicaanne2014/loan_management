import Decimal from "decimal.js";
import {
  accruedFee, feeSchedule, replayBank, termsAt, type BankEvent, type BankFacility, type BankTenor, type FacilityVersion, type FeeBasis, type FeeSetup,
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
  amendments?: AmendmentRow[];
};

export type AmendmentRow = {
  id: string;
  facility_id?: string;
  amendment_no: number;
  effective_from: string;
  amendment_types: string[];
  new_plafond: string | number | null;
  new_end_date: string | null;
  new_margin_1m: string | number | null;
  new_margin_3m: string | number | null;
  new_margin_6m: string | number | null;
  borrowing_approval_ok: boolean;
  boc_approval_ok: boolean;
  notes?: string | null;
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

export function versionsFromRows(rows: AmendmentRow[] | undefined): FacilityVersion[] {
  return [...(rows ?? [])]
    .sort((a, b) => a.amendment_no - b.amendment_no)
    .map((a) => {
      const margins: FacilityVersion["margins"] = {};
      const byTenor: [BankTenor, AmendmentRow["new_margin_1m"]][] = [["1M", a.new_margin_1m], ["3M", a.new_margin_3m], ["6M", a.new_margin_6m]];
      for (const [tenor, value] of byTenor) {
        const margin = norm(value);
        if (margin !== null) margins[tenor] = margin;
      }
      const version: FacilityVersion = { from: a.effective_from };
      const plafond = norm(a.new_plafond);
      if (plafond !== null) version.plafond = plafond;
      if (a.new_end_date) version.end = a.new_end_date;
      if (Object.keys(margins).length) version.margins = margins;
      return version;
    });
}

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
      ...(row.amendments?.length ? { versions: versionsFromRows(row.amendments) } : {}),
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
  const terms = termsAt(facility, asOf);
  const plafond = new Decimal(terms.plafond);
  return {
    id: row.id,
    agreementNumber: row.agreement_number,
    bank: row.bank?.name ?? "",
    currency: row.currency_code,
    facilityType: row.facility_type,
    status: row.status,
    start: row.start_date,
    ended: asOf > terms.end,
    end: terms.end,
    plafond: terms.plafond,
    outstanding: view.outstanding,
    undrawn: view.undrawn,
    utilizationPct: plafond.minus(view.undrawn).div(plafond).times(100).toFixed(2),
    margins: terms.margins,
  };
}

export type VersionChange = { field: "PLAFOND" | "END_DATE" | "MARGIN_1M" | "MARGIN_3M" | "MARGIN_6M"; from: string | null; to: string };

export function versionHistory(row: FacilityRow) {
  const { facility } = facilityFromRow(row);
  const sorted = [...(row.amendments ?? [])].sort((a, b) => a.amendment_no - b.amendment_no);
  const versions = versionsFromRows(sorted);
  let plafond = facility.plafond;
  let end = facility.end;
  const margins: Partial<Record<BankTenor, string>> = { ...facility.margins };
  return sorted.map((a, i) => {
    const v = versions[i];
    const changes: VersionChange[] = [];
    if (v.plafond !== undefined) {
      changes.push({ field: "PLAFOND", from: plafond, to: v.plafond });
      plafond = v.plafond;
    }
    if (v.end !== undefined) {
      changes.push({ field: "END_DATE", from: end, to: v.end });
      end = v.end;
    }
    for (const tenor of ["1M", "3M", "6M"] as BankTenor[]) {
      const next = v.margins?.[tenor];
      if (next === undefined) continue;
      changes.push({ field: `MARGIN_${tenor}` as VersionChange["field"], from: margins[tenor] ?? null, to: next });
      margins[tenor] = next;
    }
    return { no: a.amendment_no, effectiveFrom: a.effective_from, types: a.amendment_types, changes, borrowingOk: a.borrowing_approval_ok, bocOk: a.boc_approval_ok, notes: a.notes ?? null };
  });
}

export function detailOf(row: FacilityRow, eventRows: EventRow[], asOf: string, closedThrough: string | null) {
  const { facility } = facilityFromRow(row);
  const events = eventsFromRows(eventRows);
  const reversed = new Set(eventRows.filter((e) => e.event_type === "REVERSAL").map((e) => e.reverses_event_id));
  const canRecord = row.status === "ACTIVE";
  return {
    ...summarizeFacility(row, eventRows, asOf),
    canRecord,
    canAmend: canRecord,
    lastSeq: lastSeqOf(eventRows),
    lastAmendmentNo: (row.amendments ?? []).reduce((max, a) => Math.max(max, a.amendment_no), 0),
    versions: versionHistory(row),
    baseTerms: { plafond: String(row.plafond_amount), end: row.end_date, margins: facilityFromRow(row).facility.margins },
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
  const endInForce = termsAt(facility, monthEnd).end;
  if (monthEnd > endInForce) warnings.push(`Bulan ${monthEnd} sesudah fasilitas berakhir (${endInForce}). Perhitungan berhenti di tanggal akhir.`);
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
