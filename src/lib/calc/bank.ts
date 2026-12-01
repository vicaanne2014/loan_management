import Decimal from "decimal.js";
import { addDays, addMonths, daysBetween } from "@/lib/calc/engine";

export type BankTenor = "1M" | "3M" | "6M";
export type FeeBasis = "UTILIZATION" | "UNDRAWN";
export type FeeTier = { minRatio: string; rate: string };
export type FeeSetup = { basis: FeeBasis | null; tiers: Partial<Record<FeeBasis, FeeTier[]>>; paymentDays: string[] };
export type BankFacility = {
  plafond: string;
  facilityType: "REVOLVING" | "TERM_LOAN";
  start: string;
  end: string;
  margins: Partial<Record<BankTenor, string>>;
};
export type BankEvent =
  | { type: "DRAWDOWN"; id: string; date: string; amount: string; tenor: BankTenor; benchmarkRate?: string | null }
  | { type: "ROLLOVER"; drawdownId: string; date: string; benchmarkRate?: string | null }
  | { type: "RATE"; drawdownId: string; periodStart: string; benchmarkRate: string }
  | { type: "REPAYMENT"; drawdownId: string; date: string; principal: string };

export type PeriodStatus = "WAITING_RATE" | "ACTIVE" | "MATURED" | "PAID";
export type Fee = { rate: string; fee: string };

const TENOR_MONTHS: Record<BankTenor, number> = { "1M": 1, "3M": 3, "6M": 6 };
const BASES: FeeBasis[] = ["UNDRAWN", "UTILIZATION"];
const MAX_FEE_RATE = "0.5";

const money = (v: Decimal) => v.toFixed(4);
const hasValue = (v: string | null | undefined): v is string => v !== null && v !== undefined && v !== "";

const MAX_BENCHMARK_RATE = "0.5";
const PLAIN_NUMBER = /^\d+(\.\d+)?$/;

function checkedRate(rate: string): string {
  if (!PLAIN_NUMBER.test(rate) || new Decimal(rate).gt(MAX_BENCHMARK_RATE)) {
    throw new Error(`Rate acuan "${rate}" tidak valid. Isi dalam desimal antara 0 dan ${MAX_BENCHMARK_RATE}, mis. 0.0225 untuk 2,25%.`);
  }
  return rate;
}

function marginOf(margins: BankFacility["margins"], tenor: BankTenor): string {
  const margin = margins[tenor];
  if (!hasValue(margin)) throw new Error(`Margin tenor ${tenor} belum diisi pada fasilitas.`);
  return margin;
}

export function bankInterest(input: {
  principal: string; benchmarkRate: string | null; margins: BankFacility["margins"]; tenor: BankTenor; start: string; end: string;
}) {
  const margin = marginOf(input.margins, input.tenor);
  const days = daysBetween(input.start, input.end);
  if (!hasValue(input.benchmarkRate)) return { days, effectiveRate: null, interest: null, total: null };
  const effective = new Decimal(checkedRate(input.benchmarkRate)).plus(margin);
  const interest = new Decimal(input.principal).times(effective).times(days).div(360);
  return {
    days,
    effectiveRate: effective.toFixed(8),
    interest: money(interest),
    total: money(interest.plus(input.principal)),
  };
}

function checkTiers(basis: FeeBasis, tiers: FeeTier[] | undefined): FeeTier[] {
  const invalid = (why: string) => new Error(`Tabel tarif ${basis} ${why}.`);
  if (!tiers?.length) throw invalid("kosong");
  tiers.forEach((tier, i) => {
    const rate = new Decimal(tier.rate);
    if (!rate.isFinite() || rate.isNegative() || rate.gt(MAX_FEE_RATE)) throw invalid("memuat tarif di luar batas");
    if (i > 0 && !new Decimal(tier.minRatio).lt(tiers[i - 1].minRatio)) throw invalid("harus berurutan dari ambang tertinggi");
  });
  if (!new Decimal(tiers[tiers.length - 1].minRatio).isZero()) throw invalid("harus diakhiri ambang nol");
  return tiers;
}

function usableTables(setup: FeeSetup): Partial<Record<FeeBasis, FeeTier[]>> {
  const required = setup.basis ? [setup.basis] : BASES;
  return Object.fromEntries(
    BASES.filter((b) => required.includes(b) || setup.tiers[b]?.length).map((b) => [b, checkTiers(b, setup.tiers[b])]),
  );
}

type RawFee = { rate: string; fee: Decimal } | null;

function rawFees(setup: FeeSetup, plafond: Decimal, undrawn: Decimal, days: number): Record<FeeBasis, RawFee> {
  if (!plafond.gt(0)) throw new Error("Plafon harus lebih dari 0.");
  const tables = usableTables(setup);
  const undrawnRatio = undrawn.div(plafond);
  const ratios: Record<FeeBasis, Decimal> = { UNDRAWN: undrawnRatio, UTILIZATION: new Decimal(1).minus(undrawnRatio) };
  const feeFor = (basis: FeeBasis): RawFee => {
    const tier = tables[basis]?.find((t) => ratios[basis].gte(t.minRatio));
    return tier ? { rate: tier.rate, fee: undrawn.times(tier.rate).times(days).div(360) } : null;
  };
  return { UNDRAWN: feeFor("UNDRAWN"), UTILIZATION: feeFor("UTILIZATION") };
}

const publicFee = (raw: RawFee): Fee | null => (raw ? { rate: raw.rate, fee: money(raw.fee) } : null);

export function feeForPeriod(setup: FeeSetup, plafond: string, undrawn: string, days: number) {
  const raw = rawFees(setup, new Decimal(plafond), new Decimal(undrawn), days);
  return {
    byUndrawn: publicFee(raw.UNDRAWN),
    byUtilization: publicFee(raw.UTILIZATION),
    official: setup.basis ? money(raw[setup.basis]!.fee) : null,
  };
}

type Period = { start: string; end: string; benchmarkRate: string | null };
type Drawdown = { id: string; date: string; principal: Decimal; tenor: BankTenor; repaidOn: string | null; periods: Period[] };

const SAME_DAY_ORDER = { REPAYMENT: 0, ROLLOVER: 1, DRAWDOWN: 2 } as const;
type DatedEvent = Exclude<BankEvent, { type: "RATE" }>;

function usedAmount(facility: BankFacility, drawdowns: Drawdown[], asOf?: string): Decimal {
  return drawdowns
    .filter((d) => !asOf || d.date <= asOf)
    .filter((d) => facility.facilityType === "TERM_LOAN" || !d.repaidOn || (asOf !== undefined && d.repaidOn > asOf))
    .reduce((sum, d) => sum.plus(d.principal), new Decimal(0));
}

function newPeriod(start: string, tenor: BankTenor, benchmarkRate: string | null | undefined): Period {
  return { start, end: addMonths(start, TENOR_MONTHS[tenor]), benchmarkRate: hasValue(benchmarkRate) ? checkedRate(benchmarkRate) : null };
}

function openDrawdown(drawdowns: Drawdown[], id: string): Drawdown {
  const found = drawdowns.find((d) => d.id === id);
  if (!found) throw new Error(`Drawdown ${id} tidak ditemukan.`);
  if (found.repaidOn) throw new Error(`Drawdown ${id} sudah lunas pada ${found.repaidOn}.`);
  return found;
}

function applyDated(facility: BankFacility, drawdowns: Drawdown[], event: DatedEvent) {
  if (event.type === "DRAWDOWN") {
    const amount = new Decimal(event.amount || 0);
    if (!amount.gt(0)) throw new Error("Nilai drawdown harus lebih dari 0.");
    if (event.date < facility.start || event.date > facility.end) {
      throw new Error(`Tanggal drawdown ${event.date} di luar periode fasilitas (${facility.start} sampai ${facility.end}).`);
    }
    if (drawdowns.some((d) => d.id === event.id)) throw new Error(`Drawdown ${event.id} sudah tercatat.`);
    marginOf(facility.margins, event.tenor);
    const undrawn = new Decimal(facility.plafond).minus(usedAmount(facility, drawdowns));
    if (amount.gt(undrawn)) {
      throw new Error(`Drawdown ${money(amount)} pada ${event.date} melebihi undrawn ${money(undrawn)}.`);
    }
    drawdowns.push({
      id: event.id, date: event.date, principal: amount, tenor: event.tenor, repaidOn: null,
      periods: [newPeriod(event.date, event.tenor, event.benchmarkRate)],
    });
    return;
  }

  const drawdown = openDrawdown(drawdowns, event.drawdownId);
  const current = drawdown.periods[drawdown.periods.length - 1];
  if (event.type === "ROLLOVER") {
    if (event.date !== current.end) throw new Error(`Rollover harus mulai pada akhir periode terakhir (${current.end}).`);
    drawdown.periods.push(newPeriod(event.date, drawdown.tenor, event.benchmarkRate));
    return;
  }
  if (!new Decimal(event.principal || 0).eq(drawdown.principal)) {
    throw new Error(`Pelunasan harus pokok penuh ${money(drawdown.principal)}. Pelunasan sebagian tidak diizinkan.`);
  }
  if (event.date < current.end) {
    throw new Error(`Pelunasan ${event.date} sebelum jatuh tempo periode berjalan (${current.end}).`);
  }
  drawdown.repaidOn = event.date;
}

function buildLedger(facility: BankFacility, events: BankEvent[]): Drawdown[] {
  const dated = events
    .filter((e): e is DatedEvent => e.type !== "RATE")
    .sort((a, b) => a.date.localeCompare(b.date) || SAME_DAY_ORDER[a.type] - SAME_DAY_ORDER[b.type]);
  const drawdowns: Drawdown[] = [];
  dated.forEach((event) => applyDated(facility, drawdowns, event));

  for (const event of events) {
    if (event.type !== "RATE") continue;
    if (!hasValue(event.benchmarkRate)) throw new Error("Rate acuan wajib diisi.");
    const period = drawdowns.find((d) => d.id === event.drawdownId)?.periods.find((p) => p.start === event.periodStart);
    if (!period) throw new Error(`Tidak ada periode yang mulai ${event.periodStart} pada drawdown ${event.drawdownId}.`);
    if (period.benchmarkRate !== null) throw new Error(`Periode ${event.periodStart} sudah punya rate. Koreksi lewat pembalik.`);
    period.benchmarkRate = checkedRate(event.benchmarkRate);
  }

  const unpriced = drawdowns.find((d) => d.repaidOn && d.periods[d.periods.length - 1].benchmarkRate === null);
  if (unpriced) throw new Error(`Drawdown ${unpriced.id} tidak bisa dilunasi: periode berjalan masih menunggu rate.`);
  return drawdowns;
}

function statusOf(drawdown: Drawdown, period: Period, asOf: string): PeriodStatus {
  const isLast = period === drawdown.periods[drawdown.periods.length - 1];
  if (isLast && drawdown.repaidOn) return "PAID";
  if (period.benchmarkRate === null) return "WAITING_RATE";
  return asOf > period.end ? "MATURED" : "ACTIVE";
}

function viewAt(drawdowns: Drawdown[], asOf: string): Drawdown[] {
  return drawdowns
    .filter((d) => d.date <= asOf)
    .map((d) => ({
      ...d,
      repaidOn: d.repaidOn && d.repaidOn <= asOf ? d.repaidOn : null,
      periods: d.periods.filter((p) => p.start <= asOf),
    }));
}

function warningsOf(facility: BankFacility, drawdown: Drawdown, period: Period): string[] {
  const warnings: string[] = [];
  if (period.end > facility.end) warnings.push(`Periode berakhir ${period.end}, melewati akhir fasilitas ${facility.end}.`);
  const isLast = period === drawdown.periods[drawdown.periods.length - 1];
  if (isLast && drawdown.repaidOn && drawdown.repaidOn > period.end) {
    const late = daysBetween(period.end, drawdown.repaidOn);
    warnings.push(`Dilunasi ${drawdown.repaidOn}, sesudah jatuh tempo ${period.end} tanpa rollover: bunga ${late} hari itu tidak dihitung.`);
  }
  return warnings;
}

export function replayBank(facility: BankFacility, events: BankEvent[], asOf: string) {
  const drawdowns = viewAt(buildLedger(facility, events), asOf);
  const outstanding = drawdowns.filter((d) => !d.repaidOn).reduce((sum, d) => sum.plus(d.principal), new Decimal(0));
  return {
    outstanding: money(outstanding),
    undrawn: money(new Decimal(facility.plafond).minus(usedAmount(facility, drawdowns))),
    drawdowns: drawdowns.map((d) => ({
      id: d.id,
      tenor: d.tenor,
      principal: money(d.principal),
      repaidOn: d.repaidOn,
      periods: d.periods.map((p) => ({
        start: p.start,
        end: p.end,
        benchmarkRate: p.benchmarkRate,
        ...bankInterest({
          principal: d.principal.toString(), benchmarkRate: p.benchmarkRate, margins: facility.margins,
          tenor: d.tenor, start: p.start, end: p.end,
        }),
        status: statusOf(d, p, asOf),
        warnings: warningsOf(facility, d, p),
      })),
    })),
  };
}

const isMonthEnd = (date: string) => addDays(date, 1).slice(8) === "01";

function datesBetweenYears(from: string, to: string): number[] {
  const first = Number(from.slice(0, 4));
  return Array.from({ length: Number(to.slice(0, 4)) - first + 1 }, (_, i) => first + i);
}

function monthEnds(from: string, to: string): string[] {
  return datesBetweenYears(from, to).flatMap((year) =>
    Array.from({ length: 12 }, (_, month) => new Date(Date.UTC(year, month + 1, 0)).toISOString().slice(0, 10)),
  );
}

function paymentDates(paymentDays: string[], from: string, to: string): string[] {
  return paymentDays.flatMap((day) => {
    const match = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.exec(day);
    if (!match) throw new Error(`Tanggal bayar commitment fee harus berformat BB-HH, bukan "${day}".`);
    return datesBetweenYears(from, to).map((year) => {
      const lastDay = new Date(Date.UTC(year, Number(match[1]), 0)).getUTCDate();
      return `${year}-${match[1]}-${String(Math.min(Number(match[2]), lastDay)).padStart(2, "0")}`;
    });
  });
}

function rawSchedule(facility: BankFacility, setup: FeeSetup, events: BankEvent[], until: string) {
  const drawdowns = buildLedger(facility, events);
  const stop = until < facility.end ? until : facility.end;
  if (stop <= facility.start) return [];
  const boundaries = [
    ...drawdowns.flatMap((d) => (d.repaidOn ? [d.date, d.repaidOn] : [d.date])),
    ...monthEnds(facility.start, stop),
    ...paymentDates(setup.paymentDays, facility.start, stop),
  ].filter((d) => d > facility.start && d < stop);
  const points = [facility.start, ...[...new Set(boundaries)].sort(), stop];
  const plafond = new Decimal(facility.plafond);

  return points.slice(0, -1).map((start, i) => {
    const end = points[i + 1];
    const days = daysBetween(start, end);
    const undrawn = plafond.minus(usedAmount(facility, drawdowns, start));
    return { start, end, days, undrawn, fees: rawFees(setup, plafond, undrawn, days) };
  });
}

export function feeSchedule(facility: BankFacility, setup: FeeSetup, events: BankEvent[], until: string) {
  return rawSchedule(facility, setup, events, until).map((s) => ({
    start: s.start,
    end: s.end,
    days: s.days,
    undrawn: money(s.undrawn),
    byUndrawn: publicFee(s.fees.UNDRAWN),
    byUtilization: publicFee(s.fees.UTILIZATION),
    official: setup.basis ? money(s.fees[setup.basis]!.fee) : null,
  }));
}

export function accruedFee(facility: BankFacility, setup: FeeSetup, events: BankEvent[], monthEnd: string) {
  if (!isMonthEnd(monthEnd)) throw new Error(`Tanggal accrued harus akhir bulan, bukan ${monthEnd}.`);
  const paid = paymentDates(setup.paymentDays, facility.start, monthEnd)
    .filter((d) => d >= facility.start && d <= monthEnd)
    .sort();
  const from = paid.at(-1) ?? facility.start;
  const segments = rawSchedule(facility, setup, events, monthEnd).filter((s) => s.start >= from);
  const tables = usableTables(setup);
  const total = (basis: FeeBasis) =>
    tables[basis] ? money(segments.reduce((sum, s) => sum.plus(s.fees[basis]!.fee), new Decimal(0))) : null;

  return {
    from,
    to: monthEnd,
    byUndrawn: total("UNDRAWN"),
    byUtilization: total("UTILIZATION"),
    official: setup.basis ? total(setup.basis) : null,
  };
}
