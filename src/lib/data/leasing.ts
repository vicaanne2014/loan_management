import Decimal from "decimal.js";

export const LEASING_SELECT = "*, financed_amount::text, interest_rate::text, lessor(name), leasing_installment(due_date, principal::text, interest::text, paid_date)";

export type LeasingRow = {
  id: string;
  contract_number: string;
  asset_description: string;
  fixed_asset_number: string | null;
  currency_code: string;
  financed_amount: string;
  tenor_months: number;
  interest_rate: string;
  start_date: string;
  status: string;
  lessor: { name: string } | null;
  leasing_installment: { due_date: string; principal: string; interest: string; paid_date: string | null }[];
};

export function leasingView(row: LeasingRow, asOf: string) {
  const schedule = [...row.leasing_installment].sort((a, b) => a.due_date.localeCompare(b.due_date));
  const paid = schedule.filter((x) => x.paid_date).reduce((a, x) => a.plus(x.principal), new Decimal(0));
  const next = schedule.find((x) => !x.paid_date);
  return {
    id: row.id,
    bank: row.lessor?.name ?? "",
    agreementNumber: row.contract_number,
    asset: row.asset_description,
    fixedAsset: row.fixed_asset_number,
    currency: row.currency_code,
    financed: new Decimal(row.financed_amount).toFixed(4),
    outstanding: new Decimal(row.financed_amount).minus(paid).toFixed(4),
    nextDue: next?.due_date ?? null,
    nextAmount: next ? new Decimal(next.principal).plus(next.interest).toFixed(4) : null,
    late: !!next && next.due_date < asOf,
    end: schedule.at(-1)?.due_date ?? "",
    tenor: row.tenor_months,
    rate: row.interest_rate,
    start: row.start_date,
    status: row.status,
  };
}

export type LeasingView = ReturnType<typeof leasingView>;

export const byLessor = (a: LeasingView, b: LeasingView) => a.bank.localeCompare(b.bank) || a.agreementNumber.localeCompare(b.agreementNumber);
