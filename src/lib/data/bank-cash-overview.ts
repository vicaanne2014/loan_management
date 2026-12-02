import Decimal from "decimal.js";
import { replayBank, termsAt } from "@/lib/calc/bank";
import { daysBetween } from "@/lib/calc/engine";
import { eventsFromRows, facilityFromRow, summarizeFacility, type EventRow, type FacilityRow } from "@/lib/data/bank-cash";

export type CashInput = { row: FacilityRow; events: EventRow[] };

export type BankDueKind = "PERIOD_END" | "OWED_INTEREST" | "FACILITY_END";
export type BankDueItem = {
  key: string;
  kind: BankDueKind;
  facilityId: string;
  drawdownId: string | null;
  agreement: string;
  bank: string;
  currency: string;
  due: string;
  days: number;
  principal: string | null;
  interest: string | null;
  amount: string | null;
  waitingRate: boolean;
};

export type FeeMonthJoined = {
  facility_id: string;
  month_end: string;
  fee_undrawn: string | null;
  fee_utilization: string | null;
  official_amount: string | null;
  adjustment_amount: string | null;
  bank_cash_facility: { agreement_number: string; currency_code: string; is_deleted: boolean; bank: { name: string } | null };
};

const zero = () => new Decimal(0);
const money = (v: Decimal) => v.toFixed(4);
const text = (v: string | null | undefined) => (v === null || v === undefined ? "" : String(v));

export function bankDueItems(inputs: CashInput[], asOf: string): BankDueItem[] {
  const items: BankDueItem[] = [];
  for (const { row, events } of inputs) {
    if (row.status !== "ACTIVE") continue;
    const { facility } = facilityFromRow(row);
    const view = replayBank(facility, eventsFromRows(events), asOf);
    const common = { facilityId: row.id, agreement: row.agreement_number, bank: row.bank?.name ?? "", currency: row.currency_code };
    for (const drawdown of view.drawdowns) {
      const last = drawdown.periods[drawdown.periods.length - 1];
      for (const period of drawdown.periods) {
        if (period.owes) {
          items.push({
            ...common, key: `${row.id}:OWED:${drawdown.id}:${period.start}`, kind: "OWED_INTEREST", drawdownId: drawdown.id, due: period.end,
            days: daysBetween(asOf, period.end), principal: null, interest: period.interest, amount: period.interest, waitingRate: period.interest === null,
          });
        }
      }
      if (!drawdown.repaidOn && last) {
        const amount = last.interest === null ? null : money(new Decimal(drawdown.principal).plus(last.interest));
        items.push({
          ...common, key: `${row.id}:END:${drawdown.id}:${last.start}`, kind: "PERIOD_END", drawdownId: drawdown.id, due: last.end,
          days: daysBetween(asOf, last.end), principal: drawdown.principal, interest: last.interest, amount, waitingRate: last.interest === null,
        });
      }
    }
    const endNow = termsAt(facility, asOf).end;
    if (asOf <= endNow || new Decimal(view.outstanding).gt(0)) {
      items.push({
        ...common, key: `${row.id}:FACILITY_END`, kind: "FACILITY_END", drawdownId: null, due: endNow, days: daysBetween(asOf, endNow),
        principal: view.outstanding, interest: null, amount: view.outstanding, waitingRate: false,
      });
    }
  }
  return items.sort((a, b) => a.due.localeCompare(b.due) || a.key.localeCompare(b.key));
}

export function bankSummary(inputs: CashInput[], asOf: string, currency: string) {
  const live = inputs.filter(({ row, events }) => {
    if (row.status !== "ACTIVE" || row.currency_code !== currency) return false;
    const s = summarizeFacility(row, events, asOf);
    return asOf <= s.end || new Decimal(s.outstanding).gt(0);
  });
  let outstanding = zero();
  let undrawn = zero();
  for (const { row, events } of live) {
    const s = summarizeFacility(row, events, asOf);
    outstanding = outstanding.plus(s.outstanding);
    undrawn = undrawn.plus(s.undrawn);
  }
  const items = bankDueItems(live, asOf).filter((i) => i.kind !== "FACILITY_END");
  const first = items[0];
  return {
    count: live.length,
    outstanding: money(outstanding),
    undrawn: money(undrawn),
    waitingRate: items.filter((i) => i.waitingRate).length,
    next: first ? { date: first.due, amount: first.amount, name: first.bank, facilityId: first.facilityId } : null,
  };
}

const MARGIN_LABEL = (margins: Record<string, string>) =>
  Object.entries(margins).map(([tenor, m]) => `${tenor} ${new Decimal(m).times(100).toFixed().replace(".", ",")}%`).join(" · ");

export function summaryReportRows(inputs: CashInput[], months: FeeMonthJoined[], asOf: string, currency: string) {
  const rows = inputs.filter(({ row }) => row.currency_code === currency && (row.status === "ACTIVE" || row.status === "CLOSED"));
  const dues = bankDueItems(rows, asOf).filter((i) => i.kind !== "FACILITY_END");
  return rows
    .map(({ row, events }) => {
      const s = summarizeFacility(row, events, asOf);
      const latest = months.filter((m) => m.facility_id === row.id).sort((a, b) => b.month_end.localeCompare(a.month_end))[0];
      const next = dues.find((i) => i.facilityId === row.id);
      return {
        bank: s.bank, agreement: s.agreementNumber, type: s.facilityType, status: s.status, ccy: s.currency,
        plafond: s.plafond, outstanding: s.outstanding, undrawn: s.undrawn, util: s.utilizationPct, margins: MARGIN_LABEL(s.margins),
        feeMonth: text(latest?.month_end), feeUndrawn: text(latest?.fee_undrawn), feeUtilization: text(latest?.fee_utilization), feeOfficial: text(latest?.official_amount),
        nextDue: text(next?.due),
      };
    })
    .sort((a, b) => a.bank.localeCompare(b.bank) || a.agreement.localeCompare(b.agreement));
}

export function feeRecapRows(months: FeeMonthJoined[], filter: { ccy?: string; from?: string; to?: string }) {
  if (!filter.ccy) return [];
  return months
    .filter((m) => !m.bank_cash_facility.is_deleted)
    .filter((m) => m.bank_cash_facility.currency_code === filter.ccy)
    .filter((m) => !filter.from || m.month_end >= filter.from)
    .filter((m) => !filter.to || m.month_end <= filter.to)
    .map((m) => ({
      bank: m.bank_cash_facility.bank?.name ?? "", agreement: m.bank_cash_facility.agreement_number, ccy: m.bank_cash_facility.currency_code, month: m.month_end,
      feeUndrawn: text(m.fee_undrawn), feeUtilization: text(m.fee_utilization), official: text(m.official_amount), adjustment: text(m.adjustment_amount),
    }))
    .sort((a, b) => a.agreement.localeCompare(b.agreement) || a.month.localeCompare(b.month));
}
