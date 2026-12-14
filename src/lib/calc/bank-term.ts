import Decimal from "decimal.js";
import { addMonths, daysBetween } from "@/lib/calc/engine";

export type BankTermRow = { no: number; due: string; days: number; opening: string; principal: string; interest: string | null; total: string | null; closing: string };

/** Term loan bank: pokok dibagi rata per tahun sampai akhir fasilitas; tidak bergantung rate. */
export function bankTermSchedule(input: { start: string; end: string; amount: string; rate: string | null }): BankTermRow[] {
  const dues: string[] = [];
  for (let year = 1; ; year++) {
    const due = addMonths(input.start, 12 * year);
    if (due >= input.end) break;
    dues.push(due);
  }
  dues.push(input.end);
  // sisa beberapa hari di ujung bukan angsuran tersendiri
  if (dues.length > 1 && daysBetween(dues[dues.length - 2], input.end) < 180) dues.splice(dues.length - 2, 1);
  let balance = new Decimal(input.amount);
  const each = balance.div(dues.length).toDecimalPlaces(2, Decimal.ROUND_DOWN);
  let from = input.start;
  return dues.map((due, i) => {
    const days = daysBetween(from, due);
    const principal = i === dues.length - 1 ? balance : each;
    const interest = input.rate === null ? null : balance.times(input.rate).times(days).div(360).toDecimalPlaces(2);
    const row = {
      no: i + 1, due, days, opening: balance.toFixed(4), principal: principal.toFixed(4),
      interest: interest?.toFixed(4) ?? null, total: interest ? principal.plus(interest).toFixed(4) : null, closing: balance.minus(principal).toFixed(4),
    };
    balance = balance.minus(principal);
    from = due;
    return row;
  });
}
