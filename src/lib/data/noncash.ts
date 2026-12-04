import Decimal from "decimal.js";
import { daysBetween } from "@/lib/calc/engine";

export type AgreementRow = {
  id: string;
  bank_id: string;
  agreement_number: string;
  facility_type: string;
  currency_code: string;
  plafond_amount: string | number;
  start_date: string;
  end_date: string;
  borrowing_approval_ok: boolean;
  boc_approval_ok: boolean;
  status: string;
  notes?: string | null;
  updated_at?: string | null;
  bank?: { name: string } | null;
};

export type AgreementView = {
  id: string;
  bank: string;
  agreementNumber: string;
  type: string;
  currency: string;
  plafond: string;
  start: string;
  end: string;
  status: string;
  daysLeft: number;
  ended: boolean;
};

export function agreementView(row: AgreementRow, asOf: string): AgreementView {
  const daysLeft = daysBetween(asOf, row.end_date);
  return {
    id: row.id,
    bank: row.bank?.name ?? "",
    agreementNumber: row.agreement_number,
    type: row.facility_type,
    currency: row.currency_code,
    plafond: new Decimal(row.plafond_amount).toFixed(4),
    start: row.start_date,
    end: row.end_date,
    status: row.status,
    daysLeft,
    ended: daysLeft < 0,
  };
}

export function filterAgreements<T extends { bank: string; agreementNumber: string; currency: string; status: string }>(rows: T[], filter: { q?: string; ccy?: string; status?: string }): T[] {
  const q = (filter.q ?? "").trim().toLowerCase();
  return rows
    .filter((r) => !q || r.agreementNumber.toLowerCase().includes(q) || r.bank.toLowerCase().includes(q))
    .filter((r) => !filter.ccy || r.currency === filter.ccy)
    .filter((r) => !filter.status || filter.status === "all" || r.status === filter.status);
}

export function plafondTotals(rows: AgreementView[]) {
  return ["USD", "IDR"]
    .map((currency) => {
      const own = rows.filter((r) => r.currency === currency && r.status === "ACTIVE" && !r.ended);
      return { currency, count: own.length, plafond: own.reduce((sum, r) => sum.plus(r.plafond), new Decimal(0)).toFixed(4) };
    })
    .filter((t) => t.count > 0);
}

export type NonCashDue = { key: string; id: string; agreement: string; bank: string; currency: string; plafond: string; due: string; days: number };

export function nonCashDueItems(rows: AgreementRow[], asOf: string): NonCashDue[] {
  return rows
    .filter((r) => r.status === "ACTIVE")
    .map((r) => ({
      key: `nca${r.id}`, id: r.id, agreement: r.agreement_number, bank: r.bank?.name ?? "", currency: r.currency_code,
      plafond: new Decimal(r.plafond_amount).toFixed(4), due: r.end_date, days: daysBetween(asOf, r.end_date),
    }))
    .sort((a, b) => a.due.localeCompare(b.due) || a.key.localeCompare(b.key));
}
