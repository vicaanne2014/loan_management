import Decimal from "decimal.js";
import { addMonths } from "@/lib/calc/engine";

/** Angsuran per 3 bulan: pokok tetap (dibulatkan ke atas per 10.000, seperti contoh KAF), bunga = sisa pokok × rate × hari / 360. */
export function quarterlySchedule(start: string, financed: string, months: number, annualRate: string, firstDue?: string) {
  const count = Math.max(1, Math.round(months / 3));
  let balance = new Decimal(financed);
  const fixed = balance.div(count).div(10000).toDecimalPlaces(0, Decimal.ROUND_CEIL).times(10000);
  let from = start;
  return Array.from({ length: count }, (_, i) => {
    const due = firstDue ? addMonths(firstDue, 3 * i) : addMonths(start, 3 * (i + 1));
    const days = (Date.parse(due) - Date.parse(from)) / 86_400_000;
    const principal = i === count - 1 ? balance : Decimal.min(fixed, balance);
    const interest = balance.times(annualRate).times(days).div(360);
    balance = balance.minus(principal);
    from = due;
    return { installment_no: i + 1, due_date: due, principal: principal.toFixed(4), interest: interest.toDecimalPlaces(0).toFixed(4) };
  });
}
