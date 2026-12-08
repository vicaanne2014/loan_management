import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Send } from "lucide-react";
import { pageGuard } from "@/lib/session";
import { db } from "@/lib/supabase/server";
import { FACILITY_COLS, TRANCHE_COLS, TXN_COLS, type Facility, type Tranche, type Txn } from "@/lib/data/cols";
import { today } from "@/lib/today";
import { drawdownLabelsFor } from "@/lib/data/txn";
import { daysBetween } from "@/lib/calc/engine";
import { loadCashInputs } from "@/lib/data/bank-cash-load";
import { bankDueItems, type BankDueKind } from "@/lib/data/bank-cash-overview";
import { nonCashDueItems } from "@/lib/data/noncash";
import { loadAgreements } from "@/app/(app)/bank-loans/noncash-agreements/store";
import { date, money, TXN_TYPE_LABEL } from "@/lib/format";
import { Badge, Card, cx, Empty, PageHeader, StatusBadge, TableWrap, Tabs } from "@/components/ui";
import { FilterSelect, SearchBox, SubmitButton } from "@/components/ui/client";
import { sendManualReminder } from "../actions";

export const metadata: Metadata = { title: "Jatuh Tempo & Overdue" };

type Item = {
  key: string; kind: "Intercompany" | "Bank Loan" | "Leasing" | "Non-Cash"; ref: string; party: string; what: string; due: string; days: number;
  amount: string | null; ccy: string; href: string; trancheId?: string; reminded?: boolean;
};

export default async function DueDates({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await pageGuard("transaction.read");
  const sp = await searchParams;
  const tab = sp.tab ?? "overdue";
  const t = today();

  if (tab === "draft" || tab === "verified") return <TaskList tab={tab} sp={sp} />;

  const [facs, trs, cash, leases, noncash, agreements, reminded] = await Promise.all([
    db().from("v_facility_position").select(FACILITY_COLS),
    db().from("v_tranche_position").select(TRANCHE_COLS).eq("status", "OPEN"),
    loadCashInputs(),
    db().from("leasing_contract").select("id, contract_number, currency_code, lessor(name), leasing_installment(installment_no, due_date, principal::text, interest::text, paid_date)").eq("is_deleted", false),
    db().from("bank_noncash_facility").select("id, instrument_number, currency_code, guarantee_amount::text, expiry_date, bank(name)").eq("is_deleted", false).eq("status", "ACTIVE"),
    loadAgreements(),
    db().from("reminder_log").select("entity_id, dedupe_key"),
  ]);
  const fMap = new Map(((facs.data ?? []) as unknown as Facility[]).map((f) => [f.id, f]));
  const remindedKeys = new Set((reminded.data ?? []).map((r) => r.dedupe_key.split("|").slice(1).join("|")));
  const labels = await drawdownLabelsFor(((trs.data ?? []) as unknown as Tranche[]).map((x) => x.facility_id));
  const items: Item[] = [];
  for (const tr of (trs.data ?? []) as unknown as Tranche[]) {
    const f = fMap.get(tr.facility_id);
    if (!f || !tr.last_period_end) continue;
    items.push({
      key: tr.id, kind: "Intercompany", ref: `${f.agreement_number} · ${labels.get(tr.id)}`, party: f.short_name ?? f.party_name,
      what: "Outstanding pokok + bunga periode", due: tr.last_period_end, days: daysBetween(t, tr.last_period_end),
      amount: tr.outstanding_principal, ccy: f.currency_code, href: `/intercompany/facilities/${f.id}?tab=kertas-kerja`, trancheId: tr.id,
      reminded: [...remindedKeys].some((k) => k.startsWith(`${tr.id}|`) || k.includes(`|T${tr.tranche_no}|`)),
    });
  }
  type Sch = { installment_no: number; due_date: string; principal: string; interest: string; paid_date: string | null };
  const BANK_WHAT: Record<BankDueKind, string> = {
    PERIOD_END: "Akhir periode bunga: pokok + bunga (PAMA membayar atau rollover)",
    OWED_INTEREST: "Bunga periode rollover belum dibayar",
    FACILITY_END: "Fasilitas berakhir",
  };
  for (const b of bankDueItems(cash, t)) {
    items.push({
      key: `bc${b.key}`, kind: "Bank Loan", ref: b.agreement, party: b.bank, what: b.waitingRate ? `${BANK_WHAT[b.kind]} — menunggu rate` : BANK_WHAT[b.kind],
      due: b.due, days: b.days, amount: b.amount, ccy: b.currency, href: `/bank-loans/cash/${b.facilityId}`,
    });
  }
  for (const l of (leases.data ?? []) as unknown as { id: string; contract_number: string; currency_code: string; lessor: { name: string }; leasing_installment: Sch[] }[]) {
    for (const s of l.leasing_installment.filter((x) => !x.paid_date)) {
      items.push({ key: `l${l.id}${s.installment_no}`, kind: "Leasing", ref: `${l.contract_number} ke-${s.installment_no}`, party: l.lessor.name,
        what: "Cicilan leasing (PAMA membayar)", due: s.due_date, days: daysBetween(t, s.due_date), amount: String(Number(s.principal) + Number(s.interest)), ccy: l.currency_code, href: `/leasing/${l.id}` });
    }
  }
  for (const n of (noncash.data ?? []) as unknown as { id: string; instrument_number: string; currency_code: string; guarantee_amount: string; expiry_date: string; bank: { name: string } }[]) {
    items.push({ key: `n${n.id}`, kind: "Non-Cash", ref: n.instrument_number, party: n.bank.name,
      what: "Jatuh tempo instrumen (monitoring — bukan pembayaran)", due: n.expiry_date, days: daysBetween(t, n.expiry_date), amount: n.guarantee_amount, ccy: n.currency_code, href: `/bank-loans/noncash/${n.id}` });
  }
  for (const a of nonCashDueItems(agreements, t)) {
    items.push({
      key: a.key, kind: "Non-Cash", ref: a.agreement, party: a.bank, what: "Fasilitas non-cash berakhir (monitoring, bukan pembayaran)",
      due: a.due, days: a.days, amount: a.plafond, ccy: a.currency, href: `/bank-loans/noncash-agreements/${a.id}`,
    });
  }
  let rows = items.filter((i) => tab === "all" ? true : tab === "overdue" ? i.days < 0 : i.days >= 0 && i.days <= Number(sp.within ?? 90));
  if (sp.kind) rows = rows.filter((r) => r.kind === sp.kind);
  if (sp.ccy) rows = rows.filter((r) => r.ccy === sp.ccy);
  if (sp.q) rows = rows.filter((r) => `${r.ref} ${r.party}`.toLowerCase().includes(sp.q!.toLowerCase()));
  rows.sort((a, b) => a.due.localeCompare(b.due));
  const counts = { overdue: items.filter((i) => i.days < 0).length, upcoming: items.filter((i) => i.days >= 0 && i.days <= 90).length };

  return (
    <>
      <PageHeader crumbs={[{ label: "Monitoring" }, { label: "Jatuh Tempo & Overdue" }]} title="Jatuh Tempo & Overdue" />
      <Tabs active={tab} tabs={[
        { key: "overdue", label: <>Overdue {counts.overdue > 0 && <Badge tone="red" className="ml-1">{counts.overdue}</Badge>}</>, href: "/monitoring/due-dates?tab=overdue" },
        { key: "upcoming", label: `Mendatang (${counts.upcoming})`, href: "/monitoring/due-dates?tab=upcoming" },
        { key: "all", label: "Semua", href: "/monitoring/due-dates?tab=all" },
        { key: "draft", label: "Menunggu verifikasi", href: "/monitoring/due-dates?tab=draft" },
        { key: "verified", label: "Menunggu posting", href: "/monitoring/due-dates?tab=verified" },
      ]} />
      <Card className="p-5">
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <Suspense><SearchBox placeholder="Cari agreement atau perusahaan" /></Suspense>
          <Suspense>
            <FilterSelect name="kind" label="Modul" options={["Intercompany", "Bank Loan", "Leasing", "Non-Cash"].map((v) => ({ value: v, label: v }))} />
            <FilterSelect name="ccy" label="Mata uang" options={[{ value: "USD", label: "USD" }, { value: "IDR", label: "IDR" }]} />
            {tab === "upcoming" && <FilterSelect name="within" label="Dalam" allLabel="90 hari" options={[{ value: "30", label: "30 hari" }, { value: "60", label: "60 hari" }]} />}
          </Suspense>
        </div>
        <form action={sendManualReminder}>
          <input type="hidden" name="back" value={`/monitoring/due-dates?tab=${tab}`} />
          <TableWrap className="border-0">
            <table className="tbl">
              <thead><tr><th className="w-8" /><th>Modul</th><th>Referensi</th><th>Perusahaan / Lembaga</th><th>Jenis</th><th>Jatuh tempo</th><th>Umur</th><th className="r">Nilai</th><th>Reminder</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.key} className={cx(r.days < 0 && "[&>td]:bg-pama-red-50/50")}>
                    <td>{r.trancheId && <input type="checkbox" name="tranche" value={r.trancheId} aria-label={`Pilih ${r.ref}`} />}</td>
                    <td><Badge tone={r.kind === "Intercompany" ? "blue" : r.kind === "Bank Loan" ? "purple" : r.kind === "Non-Cash" ? "gray" : "orange"}>{r.kind}</Badge></td>
                    <td><Link href={r.href} className="font-medium text-pama-blue hover:underline">{r.ref}</Link></td>
                    <td>{r.party}</td>
                    <td className="text-[13px] text-ink-2">{r.what}</td>
                    <td>{date(r.due)}</td>
                    <td className={cx("num font-medium", r.days < 0 ? "text-pama-red" : r.days <= 14 ? "text-pama-yellow-700" : "text-ink-2")}>{r.days < 0 ? `+${-r.days} hari` : `H-${r.days}`}</td>
                    <td className="r">{r.amount === null ? <Badge tone="yellow">Menunggu rate</Badge> : `${r.ccy} ${money(r.amount)}`}</td>
                    <td>{r.kind === "Intercompany" ? (r.reminded ? <Badge tone="green">Terkirim</Badge> : <Badge>Belum</Badge>) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!rows.length && <Empty title={tab === "overdue" ? "Tidak ada keterlambatan" : "Tidak ada jatuh tempo pada rentang ini"} />}
          </TableWrap>
          <div className="mt-4 flex items-center justify-between gap-3 text-[13px] text-muted">
            <span>Tidak ada tombol “tandai sudah dibayar” — pembayaran hanya masuk lewat transaksi settlement di kertas kerja.</span>
            <SubmitButton variant="outline" size="sm"><Send size={14} /> Kirim reminder terpilih</SubmitButton>
          </div>
        </form>
      </Card>
    </>
  );
}

async function TaskList({ tab, sp }: { tab: "draft" | "verified"; sp: Record<string, string | undefined> }) {
  const status = tab === "draft" ? "DRAFT" : "VERIFIED";
  const { data } = await db().from("loan_transaction").select(`${TXN_COLS}, loan_facility(agreement_number, related_party(short_name, party_name))`).eq("status", status).eq("is_deleted", false).order("created_at");
  const rows = (data ?? []) as unknown as (Txn & { loan_facility: { agreement_number: string; related_party: { short_name: string | null; party_name: string } } })[];
  return (
    <>
      <PageHeader crumbs={[{ label: "Monitoring" }, { label: tab === "draft" ? "Menunggu verifikasi" : "Menunggu posting" }]} title="Jatuh Tempo & Overdue" />
      <Tabs active={tab} tabs={[
        { key: "overdue", label: "Overdue", href: "/monitoring/due-dates?tab=overdue" },
        { key: "upcoming", label: "Mendatang", href: "/monitoring/due-dates?tab=upcoming" },
        { key: "all", label: "Semua", href: "/monitoring/due-dates?tab=all" },
        { key: "draft", label: "Menunggu verifikasi", href: "/monitoring/due-dates?tab=draft" },
        { key: "verified", label: "Menunggu posting", href: "/monitoring/due-dates?tab=verified" },
      ]} />
      <Card className="p-5">
        <p className="mb-4 text-[13.5px] text-ink-2">{tab === "draft" ? "Transaksi DRAFT (input manual atau hasil sync) — Treasury Admin memeriksa lalu memverifikasi." : "Transaksi VERIFIED — Treasury Manager memposting (tidak boleh orang yang sama dengan pembuat)."}</p>
        <TableWrap className="border-0">
          <table className="tbl">
            <thead><tr><th>Fasilitas</th><th>Baris</th><th>Jenis</th><th>Disbursement</th><th className="r">Drawdown</th><th className="r">Principal</th><th className="r">Total</th><th>Sumber</th><th>Status</th><th /></tr></thead>
            <tbody>
              {rows.map((x) => (
                <tr key={x.id}>
                  <td>{x.loan_facility.agreement_number}<span className="block text-[12px] text-muted">{x.loan_facility.related_party.short_name ?? x.loan_facility.related_party.party_name}</span></td>
                  <td>{x.line_no}</td><td>{TXN_TYPE_LABEL[x.txn_type]}</td><td>{date(x.disbursement_date)}</td>
                  <td className="r">{money(x.drawdown_amount)}</td><td className="r">{money(x.settlement_principal)}</td><td className="r">{money(x.total_settlement)}</td>
                  <td className="text-[12.5px]">{x.external_ref ?? x.source_flag}</td>
                  <td><StatusBadge status={x.status} />{x.return_note && <Badge tone="yellow" className="ml-1">dikembalikan</Badge>}</td>
                  <td><Link href={`/intercompany/facilities/${x.facility_id}/transactions/${x.id}`} className="text-[13px] font-medium text-pama-blue hover:underline">Buka</Link></td>
                </tr>
              ))}
            </tbody>
          </table>
          {!rows.length && <Empty title="Tidak ada antrean" />}
        </TableWrap>
        {sp.q && null}
      </Card>
    </>
  );
}
