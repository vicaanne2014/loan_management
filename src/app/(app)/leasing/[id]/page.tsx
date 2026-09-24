import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Decimal from "decimal.js";
import { Trash2 } from "lucide-react";
import { pageGuard, hasPerm } from "@/lib/session";
import { db } from "@/lib/supabase/server";
import { today } from "@/lib/today";
import { date, money, pct } from "@/lib/format";
import { Badge, Card, CardBody, CardHead, cx, Field, FieldGrid, inputCls, Label, Notice, PageHeader, StatusBadge, TableWrap } from "@/components/ui";
import { ActionDialog } from "@/components/ui/client";
import { deleteLeasing, recordLeasingPayment } from "../../bank-loans/actions";

export const metadata: Metadata = { title: "Detail Kontrak Leasing" };

export default async function LeasingDetail({ params }: { params: Promise<{ id: string }> }) {
  const s = await pageGuard("facility.read");
  const { id } = await params;
  const { data: l } = await db().from("leasing_contract").select("*, acquisition_value::text, down_payment::text, financed_amount::text, interest_rate::text, lessor(name)").eq("id", id).eq("is_deleted", false).maybeSingle();
  if (!l) notFound();
  const { data } = await db().from("leasing_installment").select("id, installment_no, due_date, principal::text, interest::text, paid_date, paid_amount::text, payment_ref").eq("leasing_contract_id", id).order("installment_no");
  const rows = data ?? [];
  const t = today();
  const can = hasPerm(s, "facility.write");
  const paid = rows.filter((r) => r.paid_date).reduce((a, r) => a.plus(r.principal), new Decimal(0));
  return (
    <>
      <PageHeader crumbs={[{ label: "Leasing", href: "/leasing" }, { label: l.contract_number }]} back="/leasing"
        title={<>{l.contract_number} <span className="font-normal text-ink-2">— {(l.lessor as { name: string }).name}</span></>} meta={<StatusBadge status={l.status} />}
        actions={can && <ActionDialog trigger={<><Trash2 size={15} /> Hapus</>} triggerVariant="danger" variant="danger" title="Hapus kontrak?" description="Soft delete — ditolak bila sudah ada cicilan terbayar." action={deleteLeasing} hidden={{ id }} confirmLabel="Hapus" />} />
      <div className="mb-5"><Notice tone="yellow">Modul Leasing berbasis ASUMSI — belum divalidasi user.</Notice></div>
      <Card className="mb-5">
        <CardHead title="Informasi Kontrak & Aset" />
        <CardBody>
          <FieldGrid cols={4}>
            <Field label="Aset">{l.asset_description}</Field>
            <Field label="Nomor seri">{l.asset_serial}</Field>
            <Field label="Fixed Asset SAP">{l.fixed_asset_number}</Field>
            <Field label="Mulai">{date(l.start_date)}</Field>
            <Field label="Nilai perolehan">{l.currency_code} {money(l.acquisition_value)}</Field>
            <Field label="Uang muka">{money(l.down_payment)}</Field>
            <Field label="Pembiayaan">{money(l.financed_amount)}</Field>
            <Field label="Sisa pokok"><b>{money(new Decimal(l.financed_amount).minus(paid).toString())}</b></Field>
            <Field label="Tenor · rate">{l.tenor_months} bulan · {pct(l.interest_rate, 2)}</Field>
            <Field label="Saat lunas">Unit menjadi milik penuh PAMA <Badge tone="yellow">asumsi</Badge></Field>
          </FieldGrid>
        </CardBody>
      </Card>
      <Card>
        <CardHead title="Jadwal Cicilan" />
        <CardBody>
          <TableWrap>
            <table className="tbl">
              <thead><tr><th>Ke-</th><th>Jatuh tempo</th><th className="r">Pokok</th><th className="r">Bunga</th><th className="r">Cicilan</th><th>Dibayar</th><th>Status</th>{can && <th />}</tr></thead>
              <tbody>
                {rows.map((r) => {
                  const late = !r.paid_date && r.due_date < t;
                  return (
                    <tr key={r.id} className={cx(late && "[&>td]:bg-pama-red-50/50")}>
                      <td>{r.installment_no}</td><td>{date(r.due_date)}</td><td className="r">{money(r.principal)}</td><td className="r">{money(r.interest)}</td>
                      <td className="r font-medium">{money(new Decimal(r.principal).plus(r.interest).toString())}</td>
                      <td>{r.paid_date ? <>{date(r.paid_date)} <span className="text-[11.5px] text-muted">{r.payment_ref}</span></> : "—"}</td>
                      <td>{r.paid_date ? <StatusBadge status="PAID" /> : late ? <Badge tone="red">Terlambat</Badge> : <StatusBadge status="UNPAID" />}</td>
                      {can && <td>{!r.paid_date && (
                        <ActionDialog trigger="Catat bayar" triggerSize="sm" triggerVariant="outline" title={`Pembayaran cicilan ke-${r.installment_no}`} confirmLabel="Simpan" action={recordLeasingPayment} hidden={{ id: r.id, contractId: id }}>
                          <div className="grid gap-3 sm:grid-cols-3">
                            <div><Label required>Tanggal</Label><input type="date" name="paid_date" defaultValue={r.due_date} className={inputCls} /></div>
                            <div><Label>Jumlah</Label><input name="paid_amount" defaultValue={new Decimal(r.principal).plus(r.interest).toFixed(2)} className={cx(inputCls, "text-right")} /></div>
                            <div><Label>Referensi</Label><input name="payment_ref" className={inputCls} /></div>
                          </div>
                        </ActionDialog>
                      )}</td>}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableWrap>
        </CardBody>
      </Card>
    </>
  );
}
