import Decimal from "decimal.js";
import { addMonths, daysBetween } from "@/lib/calc/engine";

export type TermRate = { base: string; rateDate: string; projected: boolean };

export type TermInput = {
  drawdowns: { id: string; date: string; amount: string; margin: string }[];
  repayments: { drawdownId: string | null; date: string; amount: string }[];
  pouringDate: string;
  firstDue: string;
  installments: number;
  facilityMargin: string;
  rateFor: (periodStart: string) => TermRate | null;
  paid: Set<string>;
};

export type Segment = { principal: string; days: number };

type Priced = { base: string | null; margin: string; rate: string | null; rateDate: string | null; projected: boolean };

export type AccrualPeriod = Priced & {
  key: string; start: string; end: string; days: number; opening: string; repaid: string;
  interest: string; capitalized: string; paid: boolean; closing: string; segments: Segment[];
};

export type Installment = Priced & {
  no: number; start: string; due: string; days: number; opening: string; repaid: string;
  principal: string; interest: string; total: string; closing: string; segments: Segment[];
};

export type TermSchedule = {
  complete: boolean;
  drawdowns: { id: string; date: string; amount: string; periods: AccrualPeriod[]; atPouring: string }[];
  totalAtPouring: string;
  installments: Installment[];
  excluded: string[];
  problems: string[];
};

type Repayment = { date: string; amount: Decimal };

const D = (v: string | Decimal) => new Decimal(v || 0);
const r4 = (v: Decimal) => v.toDecimalPlaces(4, Decimal.ROUND_HALF_UP);
const ZERO = new Decimal(0);
/** Bunga yang digulung ke pokok sudah dipotong PPh (catatan Irma, lembar "B setelah PPh" contoh ASA). */
const PPH = "0.15";

function anniversaries(from: string, until: string): { start: string; end: string }[] {
  const out: { start: string; end: string }[] = [];
  for (let year = 1, start = from; start < until; year++) {
    const next = addMonths(from, 12 * year);
    const end = next < until ? next : until;
    out.push({ start, end });
    start = end;
  }
  return out;
}

function installmentSpans(input: TermInput): { start: string; due: string }[] {
  return Array.from({ length: input.installments }, (_, i) => ({
    start: i === 0 ? input.pouringDate : addMonths(input.firstDue, 12 * (i - 1)),
    due: addMonths(input.firstDue, 12 * i),
  }));
}

export function periodStarts(input: TermInput): string[] {
  const before = input.drawdowns.filter((d) => d.date < input.pouringDate).flatMap((d) => anniversaries(d.date, input.pouringDate).map((p) => p.start));
  const after = installmentSpans(input).filter((s) => s.due > s.start).map((s) => s.start);
  return [...new Set([...before, ...after])].sort();
}

function walk(opening: Decimal, start: string, end: string, repayments: Repayment[], problems: string[]) {
  const segments: Segment[] = [];
  let balance = opening;
  let repaid = ZERO;
  let weighted = ZERO;
  let from = start;
  const close = (to: string) => {
    const days = daysBetween(from, to);
    if (days > 0) {
      segments.push({ principal: balance.toFixed(4), days });
      weighted = weighted.plus(balance.times(days));
    }
    from = to;
  };
  for (const r of repayments) {
    close(r.date);
    const taken = Decimal.min(r.amount, balance);
    if (r.amount.greaterThan(balance)) problems.push(`Pelunasan ${r.date} melebihi pokok; kelebihannya diabaikan.`);
    balance = balance.minus(taken);
    repaid = repaid.plus(taken);
  }
  close(end);
  return { balance, repaid, weighted, segments };
}

export function termSchedule(input: TermInput): TermSchedule {
  const problems: string[] = [];
  const missing = new Set<string>();
  const price = (start: string, margin: string): Priced => {
    const found = input.rateFor(start);
    if (!found) {
      missing.add(start);
      return { base: null, margin, rate: null, rateDate: null, projected: false };
    }
    return { base: found.base, margin, rate: D(found.base).plus(margin).toString(), rateDate: found.rateDate, projected: found.projected };
  };
  const interestOn = (weighted: Decimal, priced: Priced) => r4(weighted.times(priced.rate ?? 0).div(360));
  const sorted = input.repayments.map((r) => ({ ...r, amount: D(r.amount) })).sort((a, b) => a.date.localeCompare(b.date));
  const used = new Set<(typeof sorted)[number]>();

  const drawdowns = input.drawdowns.filter((d) => d.date < input.pouringDate).map((d) => {
    let balance = D(d.amount);
    const mine = sorted.filter((r) => r.drawdownId === d.id && r.date <= input.pouringDate);
    const periods = anniversaries(d.date, input.pouringDate).map(({ start, end }, index): AccrualPeriod => {
      const inside = mine.filter((r) => (index === 0 ? r.date <= end : r.date > start && r.date <= end));
      inside.forEach((r) => used.add(r));
      const opening = balance;
      const step = walk(opening, start, end, inside.map((r) => ({ date: r.date < start ? start : r.date, amount: r.amount })), problems);
      const priced = price(start, d.margin);
      const interest = interestOn(step.weighted, priced);
      const key = `${d.id}:${end}`;
      const paid = input.paid.has(key);
      const capitalized = paid ? ZERO : r4(interest.times(D("1").minus(PPH)));
      balance = step.balance.plus(capitalized);
      return {
        ...priced, key, start, end, days: daysBetween(start, end), opening: opening.toFixed(4), repaid: step.repaid.toFixed(4),
        interest: interest.toFixed(4), capitalized: capitalized.toFixed(4), paid, closing: balance.toFixed(4), segments: step.segments,
      };
    });
    return { id: d.id, date: d.date, amount: D(d.amount).toFixed(4), periods, atPouring: balance.toFixed(4) };
  });

  const total = drawdowns.reduce((a, d) => a.plus(d.atPouring), ZERO);
  const excluded = input.drawdowns.filter((d) => d.date >= input.pouringDate).map((d) => d.id);
  const later = sorted.filter((r) => !used.has(r) && r.date > input.pouringDate && !excluded.includes(r.drawdownId ?? ""));
  if (sorted.some((r) => r.drawdownId === null)) problems.push("Ada pelunasan tanpa penarikan; tidak dihitung.");

  const installments: Installment[] = [];
  let balance = total;
  for (const [i, span] of installmentSpans(input).entries()) {
    if (balance.isZero()) break;
    const inside = later.filter((r) => (i === 0 || r.date > span.start) && r.date <= span.due);
    const opening = balance;
    const step = walk(opening, span.start, span.due, inside, problems);
    const days = daysBetween(span.start, span.due);
    const priced = days > 0 ? price(span.start, input.facilityMargin) : { base: null, margin: input.facilityMargin, rate: null, rateDate: null, projected: false };
    const interest = days > 0 ? interestOn(step.weighted, priced) : ZERO;
    const left = input.installments - i;
    const principal = left === 1 ? step.balance : r4(step.balance.div(left));
    balance = step.balance.minus(principal);
    installments.push({
      ...priced, no: i + 1, start: span.start, due: span.due, days, opening: opening.toFixed(4), repaid: step.repaid.toFixed(4),
      principal: principal.toFixed(4), interest: interest.toFixed(4), total: principal.plus(interest).toFixed(4), closing: balance.toFixed(4), segments: step.segments,
    });
  }

  const complete = missing.size === 0;
  if (!complete) problems.push(`Suku bunga 1 tahun tidak tersedia untuk periode mulai ${[...missing].sort().join(", ")}.`);
  return {
    complete,
    drawdowns: complete ? drawdowns : [],
    totalAtPouring: complete ? total.toFixed(4) : "0.0000",
    installments: complete ? installments : [],
    excluded,
    problems: [...new Set(problems)],
  };
}
