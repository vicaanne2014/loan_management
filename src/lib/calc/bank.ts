import Decimal from "decimal.js";
import { addDays, addMonths, daysBetween } from "@/lib/calc/engine";

export type BankTenor = "1M" | "3M" | "6M";
export type FeeBasis = "UTILIZATION" | "UNDRAWN";
export type FeeTier = { minRatio: string; rate: string };
export type FeeSetup = { basis: FeeBasis | null; tiers: Partial<Record<FeeBasis, FeeTier[]>>; paymentDays: string[] };
export type FacilityVersion = {
  from: string;
  plafond?: string;
  end?: string;
  margins?: Partial<Record<BankTenor, string>>;
};
export type BankFacility = {
  plafond: string;
  facilityType: "REVOLVING" | "TERM_LOAN";
  start: string;
  end: string;
  margins: Partial<Record<BankTenor, string>>;
  versions?: FacilityVersion[];
};
export type BankEvent =
  | { type: "DRAWDOWN"; id: string; date: string; amount: string; tenor: BankTenor; benchmarkRate?: string | null; eventId?: string }
  | { type: "ROLLOVER"; drawdownId: string; date: string; benchmarkRate?: string | null; eventId?: string }
  | { type: "RATE"; drawdownId: string; periodStart: string; benchmarkRate: string; eventId?: string }
  | { type: "REPAYMENT"; drawdownId: string; date: string; principal: string; eventId?: string }
  | { type: "INTEREST_PAYMENT"; drawdownId: string; periodStart: string; date: string; amount: string; eventId?: string }
  | { type: "REVERSAL"; reversesId: string; eventId?: string };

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

const TENORS: BankTenor[] = ["1M", "3M", "6M"];

function checkedVersions(facility: BankFacility): FacilityVersion[] {
  const versions = [...(facility.versions ?? [])].sort((a, b) => a.from.localeCompare(b.from));
  let endSoFar = facility.end;
  versions.forEach((v, i) => {
    if (i > 0 && versions[i - 1].from === v.from) throw new Error(`Dua versi fasilitas berlaku pada tanggal yang sama (${v.from}).`);
    if (v.from < facility.start) throw new Error(`Tanggal berlaku ${v.from} sebelum fasilitas mulai (${facility.start}).`);
    const margins = Object.entries(v.margins ?? {}).filter(([, m]) => hasValue(m));
    if (v.plafond === undefined && v.end === undefined && !margins.length) throw new Error(`Versi ${v.from} tidak mengubah apa pun.`);
    if (v.plafond !== undefined && !(PLAIN_NUMBER.test(v.plafond) && new Decimal(v.plafond).gt(0))) {
      throw new Error(`Plafon baru "${v.plafond}" pada ${v.from} harus angka lebih dari 0.`);
    }
    if (v.end !== undefined && v.end <= facility.start) throw new Error(`Tanggal akhir baru ${v.end} harus sesudah mulai fasilitas (${facility.start}).`);
    if (v.end !== undefined && v.end < v.from) throw new Error(`Tanggal akhir baru ${v.end} sebelum tanggal berlaku ${v.from}.`);
    if (v.from > endSoFar) throw new Error(`Tanggal berlaku ${v.from} sesudah akhir fasilitas yang berlaku (${endSoFar}).`);
    if (v.end !== undefined) endSoFar = v.end;
    for (const [tenor, m] of margins) {
      if (!TENORS.includes(tenor as BankTenor) || !PLAIN_NUMBER.test(m!) || !new Decimal(m!).gt(0) || new Decimal(m!).gt(MAX_BENCHMARK_RATE)) {
        throw new Error(`Margin ${tenor} baru "${m}" pada ${v.from} harus angka lebih dari 0 dan paling banyak ${MAX_BENCHMARK_RATE}.`);
      }
    }
  });
  return versions;
}

export function termsAt(facility: BankFacility, date: string) {
  let plafond = facility.plafond;
  let end = facility.end;
  let margins: BankFacility["margins"] = { ...facility.margins };
  for (const v of checkedVersions(facility)) {
    if (v.from > date) break;
    if (v.plafond !== undefined) plafond = v.plafond;
    if (v.end !== undefined) end = v.end;
    for (const [tenor, m] of Object.entries(v.margins ?? {})) if (hasValue(m)) margins = { ...margins, [tenor]: m };
  }
  return { plafond, end, margins };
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
    official: setup.basis && raw[setup.basis] ? money(raw[setup.basis]!.fee) : null,
  };
}

type Period = { start: string; end: string; benchmarkRate: string | null; interestPaidOn: string | null; auto?: boolean };
const MAX_AUTO_PERIODS = 600;
type Drawdown = { id: string; date: string; principal: Decimal; tenor: BankTenor; repaidOn: string | null; periods: Period[] };

const SAME_DAY_ORDER = { REPAYMENT: 0, ROLLOVER: 1, DRAWDOWN: 2 } as const;
type DatedEvent = Extract<BankEvent, { type: keyof typeof SAME_DAY_ORDER }>;
type RateEvent = Extract<BankEvent, { type: "RATE" }>;
type InterestEvent = Extract<BankEvent, { type: "INTEREST_PAYMENT" }>;
type RecordedEvent = Exclude<BankEvent, { type: "REVERSAL" }>;

const INTEREST_TOLERANCE = "0.01";

function usedAmount(facility: BankFacility, drawdowns: Drawdown[], asOf?: string): Decimal {
  return drawdowns
    .filter((d) => !asOf || d.date <= asOf)
    .filter((d) => facility.facilityType === "TERM_LOAN" || !d.repaidOn || (asOf !== undefined && d.repaidOn > asOf))
    .reduce((sum, d) => sum.plus(d.principal), new Decimal(0));
}

function newPeriod(start: string, tenor: BankTenor, benchmarkRate: string | null | undefined): Period {
  return {
    start,
    end: addMonths(start, TENOR_MONTHS[tenor]),
    benchmarkRate: hasValue(benchmarkRate) ? checkedRate(benchmarkRate) : null,
    interestPaidOn: null,
  };
}

function rollForward(drawdown: Drawdown, until: string) {
  if (drawdown.repaidOn) return;
  for (let steps = 0; ; steps++) {
    const last = drawdown.periods[drawdown.periods.length - 1];
    if (last.end >= until) return;
    if (steps >= MAX_AUTO_PERIODS) throw new Error(`Terlalu banyak periode otomatis pada drawdown ${drawdown.id}. Periksa tanggal acuan ${until}.`);
    drawdown.periods.push({ ...newPeriod(last.end, drawdown.tenor, null), auto: true });
  }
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
    const terms = termsAt(facility, event.date);
    if (event.date < facility.start || event.date > terms.end) {
      throw new Error(`Tanggal drawdown ${event.date} di luar periode fasilitas (${facility.start} sampai ${terms.end}).`);
    }
    if (drawdowns.some((d) => d.id === event.id)) throw new Error(`Drawdown ${event.id} sudah tercatat.`);
    marginOf(terms.margins, event.tenor);
    const undrawn = new Decimal(terms.plafond).minus(usedAmount(facility, drawdowns));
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
  rollForward(drawdown, event.date);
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
    if (!current.auto) throw new Error(`Pelunasan ${event.date} sebelum jatuh tempo periode berjalan (${current.end}).`);
    current.end = event.date;
  }
  drawdown.repaidOn = event.date;
}

function periodOf(drawdown: Drawdown | undefined, drawdownId: string, periodStart: string): Period {
  const period = drawdown?.periods.find((p) => p.start === periodStart);
  if (!period) throw new Error(`Tidak ada periode yang mulai ${periodStart} pada drawdown ${drawdownId}.`);
  return period;
}

function applyRate(drawdowns: Drawdown[], event: RateEvent) {
  if (!hasValue(event.benchmarkRate)) throw new Error("Rate acuan wajib diisi.");
  const period = periodOf(drawdowns.find((d) => d.id === event.drawdownId), event.drawdownId, event.periodStart);
  if (period.benchmarkRate !== null) throw new Error(`Periode ${event.periodStart} sudah punya rate. Koreksi lewat pembalik.`);
  period.benchmarkRate = checkedRate(event.benchmarkRate);
}

function applyInterestPayment(facility: BankFacility, drawdowns: Drawdown[], event: InterestEvent) {
  const drawdown = drawdowns.find((d) => d.id === event.drawdownId);
  if (!drawdown) throw new Error(`Drawdown ${event.drawdownId} tidak ditemukan.`);
  const period = periodOf(drawdown, event.drawdownId, event.periodStart);
  if (period === drawdown.periods[drawdown.periods.length - 1]) {
    throw new Error("Bunga periode berjalan dibayar bersama pokok. Bayar bunga saja hanya untuk periode yang sudah di-rollover.");
  }
  const { interest } = bankInterest({
    principal: drawdown.principal.toString(), benchmarkRate: period.benchmarkRate, margins: termsAt(facility, period.start).margins,
    tenor: drawdown.tenor, start: period.start, end: period.end,
  });
  if (interest === null) throw new Error(`Periode ${period.start} masih menunggu rate, bunganya belum bisa dibayar.`);
  if (period.interestPaidOn) throw new Error(`Bunga periode ${period.start} sudah dibayar pada ${period.interestPaidOn}.`);
  if (event.date < period.end) throw new Error(`Pembayaran bunga ${event.date} sebelum periode berakhir (${period.end}).`);
  const paysInFull = PLAIN_NUMBER.test(event.amount) && new Decimal(event.amount).minus(interest).abs().lt(INTEREST_TOLERANCE);
  if (!paysInFull) throw new Error(`Pembayaran harus bunga penuh ${interest}. Pembayaran sebagian tidak diizinkan.`);
  period.interestPaidOn = event.date;
}

function ledgerOf(facility: BankFacility, events: RecordedEvent[], until?: string): Drawdown[] {
  const versions = checkedVersions(facility);
  const drawdowns: Drawdown[] = [];
  events
    .filter((e): e is DatedEvent => e.type in SAME_DAY_ORDER)
    .sort((a, b) => a.date.localeCompare(b.date) || SAME_DAY_ORDER[a.type] - SAME_DAY_ORDER[b.type])
    .forEach((event) => applyDated(facility, drawdowns, event));
  const horizonOf = (drawdownId: string) =>
    events.reduce((latest, e) => {
      if (e.type === "RATE" && e.drawdownId === drawdownId) return addDays(e.periodStart, 1) > latest ? addDays(e.periodStart, 1) : latest;
      if (e.type === "INTEREST_PAYMENT" && e.drawdownId === drawdownId) return e.date > latest ? e.date : latest;
      return latest;
    }, until ?? "");
  drawdowns.forEach((d) => rollForward(d, horizonOf(d.id)));
  events.filter((e): e is RateEvent => e.type === "RATE").forEach((event) => applyRate(drawdowns, event));
  events
    .filter((e): e is InterestEvent => e.type === "INTEREST_PAYMENT")
    .sort((a, b) => a.date.localeCompare(b.date))
    .forEach((event) => applyInterestPayment(facility, drawdowns, event));

  const unpriced = drawdowns.find((d) => d.repaidOn && d.periods[d.periods.length - 1].benchmarkRate === null);
  if (unpriced) throw new Error(`Drawdown ${unpriced.id} tidak bisa dilunasi: periode berjalan masih menunggu rate.`);
  for (const v of versions) {
    if (v.plafond === undefined) continue;
    const used = usedAmount(facility, drawdowns, v.from);
    if (used.gt(v.plafond)) throw new Error(`Plafon baru ${money(new Decimal(v.plafond))} pada ${v.from} di bawah outstanding ${money(used)}.`);
  }
  return drawdowns;
}

function periodStarts(events: RecordedEvent[], drawdownId: string): string[] {
  return events
    .flatMap((e) => {
      if (e.type === "DRAWDOWN") return e.id === drawdownId ? [e.date] : [];
      return e.type === "ROLLOVER" && e.drawdownId === drawdownId ? [e.date] : [];
    })
    .sort();
}

function dependentsOf(target: RecordedEvent, active: RecordedEvent[]): RecordedEvent[] {
  const others = active.filter((e) => e !== target);
  if (target.type === "DRAWDOWN") return others.filter((e) => e.type !== "DRAWDOWN" && e.drawdownId === target.id);
  if (target.type === "ROLLOVER") {
    const closedStart = periodStarts(active, target.drawdownId).filter((start) => start < target.date).at(-1) ?? target.date;
    return others.filter((e) => {
      if (e.type === "DRAWDOWN" || e.drawdownId !== target.drawdownId) return false;
      if (e.type === "ROLLOVER") return e.date > target.date;
      if (e.type === "RATE") return e.periodStart >= target.date;
      return e.type === "REPAYMENT" || e.periodStart >= closedStart;
    });
  }
  if (target.type === "RATE") {
    const isCurrent = periodStarts(active, target.drawdownId).at(-1) === target.periodStart;
    return others.filter((e) => {
      if (e.type === "INTEREST_PAYMENT") return e.drawdownId === target.drawdownId && e.periodStart === target.periodStart;
      return isCurrent && e.type === "REPAYMENT" && e.drawdownId === target.drawdownId;
    });
  }
  return [];
}

function activeEvents(facility: BankFacility, events: BankEvent[], until?: string): RecordedEvent[] {
  const ids = events.flatMap((e) => (e.eventId ? [e.eventId] : []));
  const repeated = ids.find((id, i) => ids.indexOf(id) !== i);
  if (repeated) throw new Error(`Penanda transaksi ${repeated} dipakai dua kali.`);

  const recorded = new Map<string, BankEvent>();
  const reversed = new Set<string>();
  let active: RecordedEvent[] = [];
  let firstBreak: Error | null = null;
  for (const event of events) {
    if (event.type !== "REVERSAL") {
      active.push(event);
      if (event.eventId) recorded.set(event.eventId, event);
      continue;
    }
    const target = recorded.get(event.reversesId);
    if (!target) throw new Error(`Transaksi yang dibalik (${event.reversesId}) tidak ditemukan sebelum pembalik ini.`);
    if (target.type === "REVERSAL") throw new Error("Baris pembalik tidak dapat dibalik.");
    if (reversed.has(event.reversesId)) throw new Error(`Transaksi ${event.reversesId} sudah dibalik.`);
    const dependents = dependentsOf(target, active);
    if (dependents.length) {
      throw new Error(
        `Tidak bisa dibalik: ${dependents.length} transaksi lain bergantung padanya (${dependents.map((d) => d.type).join(", ")}). Balik yang lebih baru dulu.`,
      );
    }
    const remaining = active.filter((e) => e !== target);
    firstBreak ??= ledgerErrorOf(facility, active, until) ? null : ledgerErrorOf(facility, remaining, until);
    active = remaining;
    reversed.add(event.reversesId);
    if (event.eventId) recorded.set(event.eventId, event);
  }
  if (firstBreak && ledgerErrorOf(facility, active, until)) {
    throw new Error(`Tidak bisa dibalik karena transaksi lain bergantung padanya: ${firstBreak.message}`, { cause: firstBreak });
  }
  return active;
}

function ledgerErrorOf(facility: BankFacility, events: RecordedEvent[], until?: string): Error | null {
  try {
    ledgerOf(facility, events, until);
    return null;
  } catch (cause) {
    return cause instanceof Error ? cause : new Error(String(cause));
  }
}

function buildLedger(facility: BankFacility, events: BankEvent[], until?: string): Drawdown[] {
  return ledgerOf(facility, activeEvents(facility, events, until), until);
}

function statusOf(drawdown: Drawdown, period: Period, asOf: string): PeriodStatus {
  const isLast = period === drawdown.periods[drawdown.periods.length - 1];
  if (isLast ? drawdown.repaidOn : period.interestPaidOn) return "PAID";
  if (period.benchmarkRate === null) return "WAITING_RATE";
  return asOf > period.end ? "MATURED" : "ACTIVE";
}

function viewAt(drawdowns: Drawdown[], asOf: string): Drawdown[] {
  return drawdowns
    .filter((d) => d.date <= asOf)
    .map((d) => ({
      ...d,
      repaidOn: d.repaidOn && d.repaidOn <= asOf ? d.repaidOn : null,
      periods: d.periods
        .filter((p) => p.start <= asOf)
        .map((p) => ({ ...p, interestPaidOn: p.interestPaidOn && p.interestPaidOn <= asOf ? p.interestPaidOn : null })),
    }));
}

function warningsOf(facility: BankFacility, drawdown: Drawdown, period: Period): string[] {
  const warnings: string[] = [];
  const endInForce = termsAt(facility, period.end).end;
  if (period.end > endInForce) warnings.push(`Periode berakhir ${period.end}, melewati akhir fasilitas ${endInForce}.`);
  return warnings;
}

function periodView(facility: BankFacility, drawdown: Drawdown, period: Period, asOf: string) {
  const amounts = bankInterest({
    principal: drawdown.principal.toString(), benchmarkRate: period.benchmarkRate, margins: termsAt(facility, period.start).margins,
    tenor: drawdown.tenor, start: period.start, end: period.end,
  });
  const rolledOver = period !== drawdown.periods[drawdown.periods.length - 1];
  const owes = rolledOver && !period.interestPaidOn;
  return {
    start: period.start,
    end: period.end,
    benchmarkRate: period.benchmarkRate,
    ...amounts,
    status: statusOf(drawdown, period, asOf),
    automatic: !!period.auto,
    interestPaidOn: period.interestPaidOn,
    owes,
    interestOwed: owes ? amounts.interest : null,
    warnings: warningsOf(facility, drawdown, period),
  };
}

export function replayBank(facility: BankFacility, events: BankEvent[], asOf: string) {
  const drawdowns = viewAt(buildLedger(facility, events, asOf), asOf);
  const outstanding = drawdowns.filter((d) => !d.repaidOn).reduce((sum, d) => sum.plus(d.principal), new Decimal(0));
  const views = drawdowns.map((d) => ({
    id: d.id,
    tenor: d.tenor,
    principal: money(d.principal),
    repaidOn: d.repaidOn,
    periods: d.periods.map((p) => periodView(facility, d, p, asOf)),
  }));
  const owed = views.flatMap((d) => d.periods.filter((p) => p.owes));
  return {
    outstanding: money(outstanding),
    undrawn: money(new Decimal(termsAt(facility, asOf).plafond).minus(usedAmount(facility, drawdowns))),
    interestOwed: money(owed.reduce((sum, p) => sum.plus(p.interestOwed ?? 0), new Decimal(0))),
    interestOwedIncomplete: owed.some((p) => p.interestOwed === null),
    drawdowns: views,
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
  const endInForce = termsAt(facility, until).end;
  const stop = until < endInForce ? until : endInForce;
  if (stop <= facility.start) return [];
  const boundaries = [
    ...drawdowns.flatMap((d) => (d.repaidOn ? [d.date, d.repaidOn] : [d.date])),
    ...checkedVersions(facility).map((v) => v.from),
    ...monthEnds(facility.start, stop),
    ...paymentDates(setup.paymentDays, facility.start, stop),
  ].filter((d) => d > facility.start && d < stop);
  const points = [facility.start, ...[...new Set(boundaries)].sort(), stop];

  return points.slice(0, -1).map((start, i) => {
    const end = points[i + 1];
    const days = daysBetween(start, end);
    const plafond = new Decimal(termsAt(facility, start).plafond);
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
    official: setup.basis && s.fees[setup.basis] ? money(s.fees[setup.basis]!.fee) : null,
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
    tables[basis] && segments.every((s) => s.fees[basis]) ? money(segments.reduce((sum, s) => sum.plus(s.fees[basis]!.fee), new Decimal(0))) : null;

  return {
    from,
    to: monthEnd,
    byUndrawn: total("UNDRAWN"),
    byUtilization: total("UTILIZATION"),
    official: setup.basis ? total(setup.basis) : null,
  };
}

export function checkAmendment(facility: BankFacility, events: BankEvent[], version: FacilityVersion) {
  const latest = [...(facility.versions ?? [])].sort((a, b) => a.from.localeCompare(b.from)).at(-1);
  if (latest && version.from <= latest.from) throw new Error(`Tanggal berlaku ${version.from} harus sesudah versi sebelumnya (${latest.from}).`);
  const amended: BankFacility = { ...facility, versions: [...(facility.versions ?? []), version] };
  const ledger = buildLedger(amended, events, version.from);
  if (version.end === undefined) return;
  for (const d of ledger.filter((x) => x.date <= version.from && (!x.repaidOn || x.repaidOn > version.from))) {
    const late = d.periods.find((p) => p.end > version.end!);
    if (late) throw new Error(`Tanggal akhir baru ${version.end} sebelum akhir periode drawdown ${d.id} (${late.end}). Lunasi atau sesuaikan dulu.`);
  }
}
