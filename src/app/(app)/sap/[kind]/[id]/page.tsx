import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Decimal from "decimal.js";
import { pageGuard, hasPerm } from "@/lib/session";
import { today } from "@/lib/today";
import { db } from "@/lib/supabase/server";
import { getFacility, listTranches, listTransactions } from "@/lib/data/txn";
import { payload } from "@/lib/integration";
import { Empty, Notice, PageHeader } from "@/components/ui";
import { JsonDocument, loadPostings } from "@/components/json-document";
import { MigrationNotice } from "@/components/migration-notice";
import { loadTermSchedule } from "@/components/term-schedule";

export const metadata: Metadata = { title: "Kirim ke SAP" };

type Doc = { key: string; kind: string; title: string; data: unknown };

async function intercompany(id: string) {
  const f = await getFacility(id);
  if (!f) return null;
  const [tranches, txns] = await Promise.all([listTranches(id), listTransactions(id)]);
  const partner = { agreement: f.agreement_number, trading_partner: f.party_name, currency: f.currency_code };
  const docs: Doc[] = [];
  const periods = txns.filter((x) => x.is_period_row && x.status === "POSTED").slice(-6);
  for (const p of periods) {
    docs.push({ key: `INV-INT:${p.id}`, kind: "INVOICE_INTEREST", title: `Invoice bunga, jatuh tempo ${p.due_date}`,
      data: payload("otcInvoice", { ...partner, invoice_type: "INTEREST", period_from: p.disbursement_date, due_date: p.due_date, interest: p.interest_amount, wht: p.wht_amount, net: new Decimal(p.interest_amount).plus(p.wht_amount).toFixed(4) }) });
  }
  for (const x of txns.filter((t) => t.status === "POSTED" && new Decimal(t.settlement_principal).gt(0)).slice(-6)) {
    docs.push({ key: `INV-PRN:${x.id}`, kind: "INVOICE_PRINCIPAL", title: `Invoice pokok, tanggal ${x.due_date}`,
      data: payload("otcInvoice", { ...partner, invoice_type: "PRINCIPAL", due_date: x.due_date, principal: x.settlement_principal }) });
  }
  const notes: string[] = [];
  if (f.facility_type === "TERM_LOAN") {
    const view = await loadTermSchedule({ facility: f, tranches, txns, query: {}, today: today() });
    if (view.result.installments.length) {
      docs.unshift({ key: `SCHEDULE:${id}`, kind: "TERM_SCHEDULE", title: "Jadwal angsuran term loan (due from)",
        data: payload("sapSchedule", { ...partner, pouring_date: view.settings.pouringDate, validated: false, installments: view.result.installments.map((i) => ({ no: i.no, due_date: i.due, principal: i.principal, interest: i.interest, total: i.total })) }) });
    } else notes.push("Jadwal angsuran belum terbentuk. Lihat tab Jadwal di detail fasilitas.");
  } else notes.push("Fasilitas revolving: jadwal tidak dikirim ke SAP karena waktu pelunasan tidak bisa diprediksi. Hanya invoice.");
  return { title: f.agreement_number, back: `/intercompany/facilities/${id}`, docs, notes };
}

async function leasing(id: string) {
  const { data } = await db().from("leasing_contract").select("contract_number, currency_code, lessor(code, name), leasing_installment(installment_no, due_date, principal::text, interest::text)").eq("id", id).maybeSingle();
  if (!data) return null;
  const l = data as unknown as { contract_number: string; currency_code: string; lessor: { code: string; name: string }; leasing_installment: { installment_no: number; due_date: string; principal: string; interest: string }[] };
  const installments = [...l.leasing_installment].sort((a, b) => a.installment_no - b.installment_no);
  return {
    title: l.contract_number, back: `/leasing/${id}`, notes: [] as string[],
    docs: [{ key: `SCHEDULE:${id}`, kind: "LEASING_SCHEDULE", title: "Jadwal pembayaran leasing", data: payload("sapSchedule", { contract: l.contract_number, vendor: l.lessor.code, currency: l.currency_code, installments }) }],
  };
}

export default async function SapPage({ params }: { params: Promise<{ kind: string; id: string }> }) {
  const s = await pageGuard("facility.read");
  const { kind, id } = await params;
  const load = kind === "intercompany" ? intercompany : kind === "leasing" ? leasing : null;
  const found = load ? await load(id) : null;
  if (!found) notFound();
  const postings = await loadPostings();
  const here = `/sap/${kind}/${id}`;
  return (
    <>
      <PageHeader crumbs={[{ label: found.title, href: found.back }, { label: "Kirim ke SAP" }]} back={found.back} title={`Kirim ke SAP — ${found.title}`} />
      {!postings.ready && <MigrationNotice what="Penyimpanan nomor jurnal" />}
      {found.notes.map((n) => <div key={n} className="mb-5"><Notice tone="blue">{n}</Notice></div>)}
      {found.docs.map((d) => (
        <JsonDocument key={d.key} title={d.title} refKey={d.key} kind={d.kind} data={d.data} back={here} canPost={postings.ready && hasPerm(s, "facility.write")} posting={postings.rows.find((p) => p.ref_key === d.key)} />
      ))}
      {!found.docs.length && <Empty title="Belum ada yang bisa dikirim" />}
    </>
  );
}
