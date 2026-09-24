import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CheckCircle2, Send, Undo2, XCircle } from "lucide-react";
import { pageGuard, hasPerm } from "@/lib/session";
import { db } from "@/lib/supabase/server";
import { QUEUE_COLS, TXN_COLS, type QueueItem, type Txn } from "@/lib/data/cols";
import { date, dateTime, money, pct } from "@/lib/format";
import { Card, CardBody, CardHead, Field, FieldGrid, Notice, PageHeader, StatusBadge } from "@/components/ui";
import { ActionDialog, PrintButton, SubmitButton } from "@/components/ui/client";
import { ApprovalTimeline } from "@/components/approval-timeline";
import { approveInvoice, rejectInvoice, submitInvoiceToOtc } from "../../actions";

export const metadata: Metadata = { title: "Detail Tagihan Bunga" };

export default async function InvoiceDetail({ params }: { params: Promise<{ id: string }> }) {
  const s = await pageGuard("transaction.read", ["TREASURY_ADMIN", "TREASURY_MANAGER", "PIC_INVOICE", "AUDITOR"]);
  const { id } = await params;
  const { data } = await db().from("invoice_interest_queue").select(`${QUEUE_COLS}, loan_facility(id, agreement_number, related_party(party_name, sap_party_number, tax_id, pic_emails))`).eq("id", id).eq("is_deleted", false).maybeSingle();
  if (!data) notFound();
  const q = data as unknown as QueueItem & { loan_facility: { id: string; agreement_number: string; related_party: { party_name: string; sap_party_number: string; tax_id: string | null; pic_emails: string[] } } };
  const { data: tx } = await db().from("loan_transaction").select(TXN_COLS).eq("id", q.transaction_id).single();
  const x = tx as unknown as Txn;
  const isPic = hasPerm(s, "invoice.approve");
  const hidden = { id };

  return (
    <>
      <PageHeader
        crumbs={[{ label: "Antrean Tagihan Bunga", href: "/monitoring/invoice-queue" }, { label: "Detail Tagihan" }]}
        back="/monitoring/invoice-queue"
        title="Detail Tagihan Bunga"
        actions={
          <>
            <PrintButton label="Download" />
            {isPic && q.status === "PENDING_APPROVAL" && (
              <>
                <ActionDialog trigger={<><Undo2 size={16} /> Revise</>} triggerVariant="warning" variant="warning" title="Kembalikan untuk revisi"
                  description="Tagihan ditolak dengan catatan revisi. Treasury memperbaiki transaksi sumber; draft baru dibuat ulang oleh generator."
                  reason reasonLabel="Catatan revisi" action={rejectInvoice} hidden={{ ...hidden, mode: "revise" }} confirmLabel="Kembalikan" />
                <ActionDialog trigger={<><CheckCircle2 size={16} /> Approve</>} title="Setujui tagihan?"
                  description={<>Netto <b>{q.currency_code} {money(q.net_amount)}</b> untuk periode {date(q.period_start)} – {date(q.period_end)}. Setelah disetujui, tagihan dapat dikirim ke PamaFix OTC.</>}
                  reason reasonRequired={false} reasonLabel="Catatan (opsional)" action={approveInvoice} hidden={hidden} confirmLabel="Setujui" />
                <ActionDialog trigger={<><XCircle size={16} /> Reject</>} triggerVariant="danger" variant="danger" title="Tolak tagihan"
                  description="Alasan wajib diisi dan tercatat permanen." reason reasonLabel="Alasan penolakan" action={rejectInvoice} hidden={{ ...hidden, mode: "reject" }} confirmLabel="Tolak" />
              </>
            )}
            {isPic && q.status === "APPROVED" && (
              <form action={submitInvoiceToOtc}><input type="hidden" name="id" value={id} /><SubmitButton pendingText="Mengirim…"><Send size={16} /> Kirim ke PamaFix OTC</SubmitButton></form>
            )}
            {isPic && q.status === "FAILED" && (
              <form action={submitInvoiceToOtc}><input type="hidden" name="id" value={id} /><SubmitButton variant="warning" pendingText="Mengirim…"><Send size={16} /> Kirim Ulang</SubmitButton></form>
            )}
          </>
        }
      />
      {q.status === "REJECTED" && q.reject_reason && <div className="mb-5"><Notice tone="red" title="Ditolak">{q.reject_reason}</Notice></div>}
      {q.status === "FAILED" && <div className="mb-5"><Notice tone="orange" title="Gagal terkirim ke OTC">{q.failure_reason}</Notice></div>}
      <div className="space-y-5">
        <Card>
          <CardHead title="Status" />
          <CardBody>
            <div className="mb-5 text-[14px] text-ink-2">Status saat ini: <span className="ml-1"><StatusBadge status={q.status} /></span></div>
            <ApprovalTimeline entityType="INVOICE" entityId={id} />
          </CardBody>
        </Card>
        <Card>
          <CardHead title="Detail Related Party" />
          <CardBody>
            <FieldGrid>
              <Field label="Nama">{q.loan_facility.related_party.party_name}</Field>
              <Field label="Nomor SAP"><span className="font-mono">{q.loan_facility.related_party.sap_party_number}</span></Field>
              <Field label="NPWP">{q.loan_facility.related_party.tax_id}</Field>
              <Field label="Email PIC">{q.loan_facility.related_party.pic_emails.join(", ") || "—"}</Field>
            </FieldGrid>
          </CardBody>
        </Card>
        <Card>
          <CardHead title="Informasi Tagihan" />
          <CardBody>
            <FieldGrid cols={3}>
              <Field label="Fasilitas"><Link href={`/intercompany/facilities/${q.loan_facility.id}?tab=kertas-kerja`} className="text-pama-blue hover:underline">{q.loan_facility.agreement_number}</Link></Field>
              <Field label="Baris kertas kerja"><Link href={`/intercompany/facilities/${q.loan_facility.id}/transactions/${x.id}`} className="text-pama-blue hover:underline">Baris {x.line_no}</Link></Field>
              <Field label="Periode bunga">{date(q.period_start)} – {date(q.period_end)} ({x.days} hari)</Field>
              <Field label="Basis bunga">{money(x.interest_base_amount)}</Field>
              <Field label="Suku bunga efektif">{pct(x.effective_rate)} ({pct(x.benchmark_rate)} + {pct(x.margin_rate)})</Field>
              <Field label="Dibuat">{dateTime(q.created_at)}</Field>
              <Field label="No. invoice OTC"><span className="font-mono">{q.otc_invoice_number ?? "—"}</span></Field>
              <Field label="Disetujui">{q.approved_at ? dateTime(q.approved_at) : "—"}</Field>
              <Field label="Dikirim">{q.submitted_at ? dateTime(q.submitted_at) : "—"}</Field>
            </FieldGrid>
          </CardBody>
        </Card>
        <Card>
          <CardHead title="Amount of the Bill" />
          <CardBody>
            <dl className="grid max-w-[520px] grid-cols-2 gap-y-2 text-[15px]">
              <dt className="text-muted">Mata uang</dt><dd className="text-right">{q.currency_code}</dd>
              <dt className="text-muted">Bunga bruto</dt><dd className="num text-right">{money(q.gross_amount)}</dd>
              <dt className="text-muted">WHT 15%</dt><dd className="num text-right text-pama-red">{money(q.wht_amount)}</dd>
              <dt className="border-t-2 border-ink pt-2 font-semibold">Netto ditagihkan</dt><dd className="num border-t-2 border-ink pt-2 text-right text-[18px] font-semibold text-pama-blue">{money(q.net_amount)}</dd>
            </dl>
          </CardBody>
        </Card>
      </div>
    </>
  );
}
