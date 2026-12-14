import Decimal from "decimal.js";
import { daysBetween } from "@/lib/calc/engine";

export const ACCOUNTS = {
  INTERCOMPANY: { label: "Bunga interco", debit: "1111101000", debitName: "Piutang bunga interco", credit: "7100101000", creditName: "Pendapatan bunga interco" },
  BANK: { label: "Bunga bank", debit: "7013001000", debitName: "Beban bunga bank", credit: "2121201000", creditName: "Utang bunga bank" },
  COMMITMENT_FEE: { label: "Commitment fee", debit: "7014002000", debitName: "Beban commitment fee", credit: "2121299000", creditName: "Utang commitment fee" },
  LEASING: { label: "Bunga leasing", debit: "7015001000", debitName: "Beban bunga leasing", credit: "2121101000", creditName: "Utang bunga leasing" },
} as const;

export type AccrualType = keyof typeof ACCOUNTS;

export type AccrualLine = {
  type: AccrualType; partner: string; partnerName: string; agreement: string; currency: string;
  from: string; to: string; days: number; amount: string;
};

/** Porsi bunga satu periode sampai akhir bulan. null bila periodenya tidak berjalan pada tanggal itu. */
export function prorate(interest: string, start: string, due: string, monthEnd: string) {
  if (start >= monthEnd || due <= monthEnd) return null;
  const days = daysBetween(start, monthEnd);
  return { days, amount: new Decimal(interest).times(days).div(daysBetween(start, due)).toFixed(2) };
}

export function journalOf(lines: AccrualLine[]) {
  const groups = new Map<string, { type: AccrualType; partner: string; currency: string; amount: Decimal }>();
  for (const l of lines) {
    const key = `${l.type}|${l.partner}|${l.currency}`;
    const g = groups.get(key) ?? { type: l.type, partner: l.partner, currency: l.currency, amount: new Decimal(0) };
    g.amount = g.amount.plus(l.amount);
    groups.set(key, g);
  }
  return [...groups.values()].map((g) => {
    const a = ACCOUNTS[g.type];
    return {
      type: g.type, trading_partner: g.partner, currency: g.currency,
      entries: [
        { posting_key: "40", account: a.debit, name: a.debitName, debit: g.amount.toFixed(2), credit: "0.00" },
        { posting_key: "50", account: a.credit, name: a.creditName, debit: "0.00", credit: g.amount.toFixed(2) },
      ],
    };
  });
}
