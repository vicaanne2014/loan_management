import "server-only";
import Decimal from "decimal.js";
import { db } from "@/lib/supabase/server";
import { FACILITY_COLS, TRANCHE_COLS, type Facility, type Tranche } from "@/lib/data/cols";
import { today } from "@/lib/today";
import { addDays, daysBetween } from "@/lib/calc/engine";

const D = (v: unknown) => new Decimal((v as string) ?? 0);

export type DueItem = {
  facilityId: string; agreement: string; party: string; trancheNo: number; dueDate: string; days: number;
  outstanding: string; currency: string; kind: "overdue" | "upcoming";
};

export async function dashboardData(ccy: string) {
  const t = today();
  const [facRes, trRes, bankRes, leaseRes, queueRes, periodRes] = await Promise.all([
    db().from("v_facility_position").select(FACILITY_COLS).neq("status", "CANCELLED"),
    db().from("v_tranche_position").select(TRANCHE_COLS),
    db().from("bank_loan").select("id, agreement_number, currency_code, limit_amount::text, bank(name), bank_repayment_schedule(due_date, principal::text, interest::text, paid_date, paid_principal::text)").eq("is_deleted", false).eq("status", "ACTIVE"),
    db().from("leasing_contract").select("id, contract_number, currency_code, financed_amount::text, lessor(name), leasing_installment(due_date, principal::text, interest::text, paid_date)").eq("is_deleted", false).eq("status", "ACTIVE"),
    db().from("invoice_interest_queue").select("transaction_id, status").eq("is_deleted", false),
    db().from("loan_transaction").select("id, facility_id, tranche_id, disbursement_date, due_date, interest_amount::text, wht_amount::text, currency_code").eq("is_period_row", true).eq("status", "POSTED").eq("is_deleted", false).lte("disbursement_date", t).gte("due_date", addDays(t, -120)),
  ]);
  const facilities = ((facRes.data ?? []) as unknown as Facility[]);
  const fac = facilities.filter((f) => f.currency_code === ccy && f.status !== "DRAFT");
  const facById = new Map(facilities.map((f) => [f.id, f]));
  const tranches = ((trRes.data ?? []) as unknown as Tranche[]).filter((x) => facById.get(x.facility_id)?.currency_code === ccy);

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

  const due: DueItem[] = [];
  for (const tr of tranches) {
    if (tr.status !== "OPEN" || !tr.last_period_end) continue;
    const f = facById.get(tr.facility_id)!;
    const days = daysBetween(t, tr.last_period_end);
    if (days > 90) continue;
    due.push({
      facilityId: f.id, agreement: f.agreement_number, party: f.short_name ?? f.party_name, trancheNo: tr.tranche_no,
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

  // bank loan
  type Sch = { due_date: string; principal: string; interest: string; paid_date: string | null; paid_principal: string | null };
  const banks = ((bankRes.data ?? []) as unknown as { agreement_number: string; currency_code: string; limit_amount: string; bank: { name: string }; bank_repayment_schedule: Sch[] }[]).filter((b) => b.currency_code === ccy);
  let bankOut = new Decimal(0);
  let bankNext: { date: string; amount: string; name: string } | null = null;
  for (const b of banks) {
    const paid = sum(b.bank_repayment_schedule.filter((s) => s.paid_date).map((s) => D(s.paid_principal)));
    bankOut = bankOut.plus(D(b.limit_amount).minus(paid));
    const next = b.bank_repayment_schedule.filter((s) => !s.paid_date).sort((a, c) => a.due_date.localeCompare(c.due_date))[0];
    if (next && (!bankNext || next.due_date < bankNext.date)) {
      bankNext = { date: next.due_date, amount: D(next.principal).plus(D(next.interest)).toFixed(4), name: b.bank.name };
    }
  }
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

  return {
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
    bank: { count: banks.length, outstanding: bankOut.toFixed(4), next: bankNext },
    leasing: { count: leases.length, outstanding: leaseOut.toFixed(4), next: leaseNext },
    net: outstanding.minus(bankOut).minus(leaseOut).toFixed(4),
  };
}

export async function systemHealth() {
  const { data: logs } = await db().from("integration_log").select("system, success, created_at, error").order("created_at", { ascending: false }).limit(200);
  const latest = new Map<string, { system: string; success: boolean; created_at: string; error: string | null }>();
  for (const l of logs ?? []) if (!latest.has(l.system)) latest.set(l.system, l);
  const { data: jobs } = await db().from("job_run").select("job_name, status, started_at, message").order("started_at", { ascending: false }).limit(50);
  return { systems: [...latest.values()], failedJobs: (jobs ?? []).filter((j) => j.status === "FAILED").slice(0, 5) };
}
