import "server-only";
import Decimal from "decimal.js";
import { db } from "@/lib/supabase/server";
import { FACILITY_COLS, TRANCHE_COLS, type Facility, type Tranche } from "@/lib/data/cols";
import { today } from "@/lib/today";
import { addDays, daysBetween } from "@/lib/calc/engine";
import { drawdownLabelsFor } from "@/lib/data/txn";
import { loadCashInputs } from "@/lib/data/bank-cash-load";
import { bankDueItems, bankSummary } from "@/lib/data/bank-cash-overview";

const D = (v: unknown) => new Decimal((v as string) ?? 0);

export type DueItem = {
  facilityId: string; agreement: string; party: string; trancheNo: number; drawdownLabel: string; dueDate: string; days: number;
  outstanding: string; currency: string; kind: "overdue" | "upcoming";
};

export type Reminder = {
  key: string; module: "interco" | "bank" | "leasing"; href: string; party: string; ref: string; dueDate: string; days: number; currency: string; amount: string | null;
};

const REMIND_DAYS = 14;

export async function dashboardData(ccy: string) {
  const t = today();
  const [facRes, trRes, cashInputs, leaseRes, queueRes, periodRes] = await Promise.all([
    db().from("v_facility_position").select(FACILITY_COLS).neq("status", "CANCELLED"),
    db().from("v_tranche_position").select(TRANCHE_COLS),
    loadCashInputs(),
    db().from("leasing_contract").select("id, contract_number, currency_code, financed_amount::text, lessor(name), leasing_installment(due_date, principal::text, interest::text, paid_date)").eq("is_deleted", false).eq("status", "ACTIVE"),
    db().from("invoice_interest_queue").select("transaction_id, status").eq("is_deleted", false),
    db().from("loan_transaction").select("id, facility_id, tranche_id, disbursement_date, due_date, interest_amount::text, wht_amount::text, currency_code").eq("is_period_row", true).eq("status", "POSTED").eq("is_deleted", false).lte("disbursement_date", t).gte("due_date", addDays(t, -120)),
  ]);
  const facilities = ((facRes.data ?? []) as unknown as Facility[]);
  const fac = facilities.filter((f) => f.currency_code === ccy && f.status !== "DRAFT");
  const facById = new Map(facilities.map((f) => [f.id, f]));
  const tranches = ((trRes.data ?? []) as unknown as Tranche[]).filter((x) => facById.has(x.facility_id));

  const sum = (xs: Decimal[]) => xs.reduce((a, b) => a.plus(b), new Decimal(0));
  const plafond = sum(fac.map((f) => D(f.plafond_amount)));
  const outstanding = sum(fac.map((f) => D(f.outstanding_amount)));
  const undrawn = sum(fac.map((f) => D(f.undrawn_amount)));
  const util = plafond.gt(0) ? outstanding.div(plafond).times(100) : new Decimal(0);

  const byParty = new Map<string, { party: string; amount: Decimal; plafond: Decimal; facilityId: string }>();
  for (const f of fac) {
    const k = f.short_name ?? f.party_name;
    const cur = byParty.get(k) ?? { party: k, amount: new Decimal(0), plafond: new Decimal(0), facilityId: f.id };
    cur.amount = cur.amount.plus(D(f.outstanding_amount));
    cur.plafond = cur.plafond.plus(D(f.plafond_amount));
    byParty.set(k, cur);
  }

  const labels = await drawdownLabelsFor(tranches.map((x) => x.facility_id));
  const due: DueItem[] = [];
  const reminders: Reminder[] = []; // semua mata uang
  for (const tr of tranches) {
    if (tr.status !== "OPEN" || !tr.last_period_end) continue;
    const f = facById.get(tr.facility_id)!;
    const days = daysBetween(t, tr.last_period_end);
    if (days > 90) continue;
    if (days <= REMIND_DAYS) {
      reminders.push({
        key: `i:${f.id}:${tr.tranche_no}`, module: "interco", href: `/intercompany/facilities/${f.id}`, party: f.short_name ?? f.party_name,
        ref: `${f.agreement_number} · ${labels.get(tr.id)!}`, dueDate: tr.last_period_end, days, currency: f.currency_code, amount: tr.outstanding_principal,
      });
    }
    if (f.currency_code !== ccy) continue;
    due.push({
      facilityId: f.id, agreement: f.agreement_number, party: f.short_name ?? f.party_name, trancheNo: tr.tranche_no, drawdownLabel: labels.get(tr.id)!,
      dueDate: tr.last_period_end, days, outstanding: tr.outstanding_principal, currency: f.currency_code,
      kind: days < 0 ? "overdue" : "upcoming",
    });
  }
  due.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const bucket = (max: number) => {
    const xs = due.filter((d) => d.kind === "upcoming" && d.days <= max);
    return { count: xs.length, amount: sum(xs.map((x) => D(x.outstanding))).toFixed(4) };
  };

  // bunga periode berjalan & yang belum dibuatkan tagihan
  const invoiced = new Set((queueRes.data ?? []).filter((q) => q.status !== "REJECTED").map((q) => q.transaction_id));
  const current = (periodRes.data ?? []).filter((p) => p.currency_code === ccy && p.due_date >= t);
  const accrued = sum(current.map((p) => D(p.interest_amount)));
  const notInvoiced = sum(current.filter((p) => !invoiced.has(p.id)).map((p) => D(p.interest_amount)));

  const bank = bankSummary(cashInputs, t, ccy);
  const bankOut = new Decimal(bank.outstanding);
  type Inst = { due_date: string; principal: string; interest: string; paid_date: string | null };
  const leases = ((leaseRes.data ?? []) as unknown as { contract_number: string; currency_code: string; financed_amount: string; lessor: { name: string }; leasing_installment: Inst[] }[]).filter((l) => l.currency_code === ccy);
  let leaseOut = new Decimal(0);
  let leaseNext: { date: string; amount: string; name: string } | null = null;
  for (const l of leases) {
    const paid = sum(l.leasing_installment.filter((s) => s.paid_date).map((s) => D(s.principal)));
    leaseOut = leaseOut.plus(D(l.financed_amount).minus(paid));
    const next = l.leasing_installment.filter((s) => !s.paid_date).sort((a, c) => a.due_date.localeCompare(c.due_date))[0];
    if (next && (!leaseNext || next.due_date < leaseNext.date)) {
      leaseNext = { date: next.due_date, amount: D(next.principal).plus(D(next.interest)).toFixed(4), name: l.lessor.name };
    }
  }

  for (const b of bankDueItems(cashInputs, t)) {
    if (b.kind === "FACILITY_END" || b.days > REMIND_DAYS) continue;
    reminders.push({ key: `b:${b.key}`, module: "bank", href: `/bank-loans/cash/${b.facilityId}`, party: b.bank, ref: b.agreement, dueDate: b.due, days: b.days, currency: b.currency, amount: b.amount });
  }
  for (const l of (leaseRes.data ?? []) as unknown as { id: string; contract_number: string; currency_code: string; lessor: { name: string }; leasing_installment: Inst[] }[]) {
    for (const s of l.leasing_installment) {
      const days = daysBetween(t, s.due_date);
      if (s.paid_date || days > REMIND_DAYS) continue;
      reminders.push({ key: `l:${l.id}:${s.due_date}`, module: "leasing", href: `/leasing/${l.id}`, party: l.lessor.name, ref: l.contract_number, dueDate: s.due_date, days, currency: l.currency_code, amount: D(s.principal).plus(D(s.interest)).toFixed(4) });
    }
  }
  reminders.sort((a, b) => a.dueDate.localeCompare(b.dueDate));

  return {
    reminders,
    today: t,
    facilityCount: fac.length,
    activeCount: fac.filter((f) => f.status === "ACTIVE").length,
    plafond: plafond.toFixed(4), outstanding: outstanding.toFixed(4), undrawn: undrawn.toFixed(4), utilization: util.toFixed(2),
    byParty: [...byParty.values()].sort((a, b) => b.amount.comparedTo(a.amount)).map((p) => ({
      party: p.party, facilityId: p.facilityId, amount: p.amount.toNumber(), plafond: p.plafond.toNumber(),
      util: p.plafond.gt(0) ? p.amount.div(p.plafond).times(100).toNumber() : 0,
    })),
    due30: bucket(30), due60: bucket(60), due90: bucket(90),
    upcoming: due.filter((d) => d.kind === "upcoming").slice(0, 6),
    overdue: due.filter((d) => d.kind === "overdue"),
    accrued: accrued.toFixed(4), notInvoiced: notInvoiced.toFixed(4),
    bank,
    leasing: { count: leases.length, outstanding: leaseOut.toFixed(4), next: leaseNext },
    net: outstanding.minus(bankOut).minus(leaseOut).toFixed(4),
  };
}
