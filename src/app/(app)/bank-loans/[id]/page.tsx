import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Decimal from "decimal.js";
import { FileText, Trash2 } from "lucide-react";
import { pageGuard, hasPerm } from "@/lib/session";
import { db } from "@/lib/supabase/server";
import { listAttachments } from "@/lib/attachments";
import { today } from "@/lib/today";
import { daysBetween } from "@/lib/calc/engine";
import { date, money } from "@/lib/format";
import { Badge, Card, CardBody, CardHead, cx, Field, FieldGrid, inputCls, Label, Notice, PageHeader, StatusBadge, TableWrap } from "@/components/ui";
import { ActionDialog } from "@/components/ui/client";
import { AuditTimeline } from "@/components/audit-timeline";
import { deleteBankLoan, recordBankPayment, reverseBankPayment } from "../actions";

export const metadata: Metadata = { title: "Detail Bank Loan" };

export default async function BankLoanDetail({ params }: { params: Promise<{ id: string }> }) {
  const s = await pageGuard("facility.read");
  const { id } = await params;
  const { data: b } = await db().from("bank_loan").select("*, limit_amount::text, bank(name)").eq("id", id).eq("is_deleted", false).maybeSingle();
  if (!b) notFound();
  const { data: sch } = await db().from("bank_repayment_schedule").select("id, installment_no, due_date, principal::text, interest::text, paid_date, paid_principal::text, paid_interest::text, payment_ref").eq("bank_loan_id", id).order("installment_no");
  const atts = await listAttachments([id]);
  const rows = sch ?? [];
  const t = today();
  const can = hasPerm(s, "facility.write");
  const paid = rows.filter((r) => r.paid_date).reduce((a, r) => a.plus(r.paid_principal ?? 0), new Decimal(0));
  const sum = (k: "principal" | "interest") => rows.reduce((a, r) => a.plus(r[k]), new Decimal(0)).toFixed(4);

  return (
    <>
      <PageHeader crumbs={[{ label: "Bank Loan", href: "/bank-loans" }, { label: b.agreement_number }]} back="/bank-loans"
        title={<>{b.agreement_number} <span className="font-normal text-ink-2">— {(b.bank as { name: string }).name}</span></>} meta={<StatusBadge status={b.status} />}
        actions={can && <ActionDialog trigger={<><Trash2 size={15} /> Hapus</>} triggerVariant="danger" variant="danger" title="Hapus bank loan?" description="Soft delete — ditolak bila sudah ada realisasi pembayaran." action={deleteBankLoan} hidden={{ id }} confirmLabel="Hapus" />} />
      <div className="mb-5"><Notice tone="yellow">Modul Bank Loan berbasis ASUMSI — bunga mengikuti dokumen bank dan tidak dihitung ulang sistem.</Notice></div>
      <div className="grid gap-5 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHead title="Informasi Agreement" />
          <CardBody>
            <FieldGrid cols={3}>
              <Field label="Bank">{(b.bank as { name: string }).name}</Field>
              <Field label="Limit">{b.currency_code} {money(b.limit_amount)}</Field>
              <Field label="Outstanding"><b>{money(new Decimal(b.limit_amount).minus(paid).toString())}</b></Field>
              <Field label="Jenis bunga">{b.interest_type} · {b.rate_description}</Field>
              <Field label="Periode">{date(b.start_date)} – {date(b.end_date)}</Field>
              <Field label="BoC Approval">{b.boc_fulfilled ? <Badge tone="green">Terpenuhi</Badge> : <Badge tone="yellow">Belum</Badge>}</Field>
              <Field label="Dokumen" className="sm:col-span-3">{atts.length ? atts.map((a) => <a key={a.id} href={`/api/attachments/${a.id}`} className="mr-3 text-pama-blue hover:underline"><FileText size={13} className="mr-1 inline" />{a.file_name}</a>) : "—"}</Field>
            </FieldGrid>
          </CardBody>
        </Card>
        <Card><CardHead title="Jejak Audit" /><CardBody><AuditTimeline entityType="bank_loan" entityId={id} limit={10} /></CardBody></Card>
      </div>
      <Card className="mt-5">
        <CardHead title="Jadwal Angsuran" sub="Realisasi vs jadwal — hari kalender aktual" />
        <CardBody>
          <TableWrap>
            <table className="tbl">
              <thead><tr><th>Ke-</th><th>Jatuh tempo</th><th className="r">Pokok</th><th className="r">Bunga</th><th className="r">Total</th><th>Dibayar</th><th className="r">Realisasi</th><th className="r">Selisih</th><th>Status</th>{can && <th />}</tr></thead>
              <tbody>
                {rows.map((r) => {
                  const total = new Decimal(r.principal).plus(r.interest);
                  const real = r.paid_date ? new Decimal(r.paid_principal ?? 0).plus(r.paid_interest ?? 0) : null;
                  const late = !r.paid_date && r.due_date < t;
                  return (
                    <tr key={r.id} className={cx(late && "[&>td]:bg-pama-red-50/50")}>
                      <td>{r.installment_no}</td><td>{date(r.due_date)}</td>
                      <td className="r">{money(r.principal)}</td><td className="r">{money(r.interest)}</td><td className="r font-medium">{money(total.toString())}</td>
                      <td>{r.paid_date ? <>{date(r.paid_date)}<span className="block text-[11.5px] text-muted">{r.payment_ref}</span></> : "—"}</td>
                      <td className="r">{real ? money(real.toString()) : "—"}</td>
                      <td className={cx("r", real && !real.eq(total) && "text-pama-red")}>{real ? money(total.minus(real).toString()) : "—"}</td>
                      <td>{r.paid_date ? <StatusBadge status="PAID" /> : late ? <Badge tone="red">Terlambat {daysBetween(r.due_date, t)} hari</Badge> : <StatusBadge status="UNPAID" />}</td>
                      {can && (
                        <td>
                          {!r.paid_date ? (
                            <ActionDialog trigger="Catat bayar" triggerSize="sm" triggerVariant="outline" title={`Realisasi angsuran ke-${r.installment_no}`} confirmLabel="Simpan" action={recordBankPayment} hidden={{ id: r.id, loanId: id }}>
                              <div className="grid gap-3 sm:grid-cols-2">
                                <div><Label required>Tanggal bayar</Label><input type="date" name="paid_date" defaultValue={r.due_date} className={inputCls} /></div>
                                <div><Label>Referensi (SAP)</Label><input name="payment_ref" className={inputCls} /></div>
                                <div><Label>Pokok dibayar</Label><input name="paid_principal" defaultValue={r.principal} className={cx(inputCls, "text-right")} /></div>
                                <div><Label>Bunga dibayar</Label><input name="paid_interest" defaultValue={r.interest} className={cx(inputCls, "text-right")} /></div>
                              </div>
                            </ActionDialog>
                          ) : (
                            <ActionDialog trigger="Batalkan" triggerSize="sm" triggerVariant="ghost" variant="danger" title="Batalkan realisasi?" reason reasonLabel="Alasan" confirmLabel="Batalkan" action={reverseBankPayment} hidden={{ id: r.id, loanId: id }} />
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
              <tfoot><tr><td colSpan={2}>TOTAL</td><td className="r">{money(sum("principal"))}</td><td className="r">{money(sum("interest"))}</td><td className="r">{money(new Decimal(sum("principal")).plus(sum("interest")).toString())}</td><td colSpan={can ? 5 : 4} /></tr></tfoot>
            </table>
          </TableWrap>
        </CardBody>
      </Card>
    </>
  );
}
