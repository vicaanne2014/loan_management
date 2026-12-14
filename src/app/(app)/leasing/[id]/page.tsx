import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Decimal from "decimal.js";
import { CalendarClock, FileText, Trash2, Wallet, Landmark } from "lucide-react";
import { pageGuard, hasPerm } from "@/lib/session";
import { db } from "@/lib/supabase/server";
import { today } from "@/lib/today";
import { date, money, pct } from "@/lib/format";
import { Badge, Card, CardBody, CardHead, cx, Field, FieldGrid, inputCls, Label, LinkButton, Notice, PageHeader, StatCard, StatusBadge, TableWrap, Tabs } from "@/components/ui";
import { ActionDialog } from "@/components/ui/client";
import { deleteLeasing, recordLeasingPayment } from "../../bank-loans/actions";

export const metadata: Metadata = { title: "Detail Kontrak Leasing" };

export default async function LeasingDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams?: Promise<{ tab?: string }> }) {
  const s = await pageGuard("facility.read");
  const { id } = await params;
  const { data: l } = await db().from("leasing_contract").select("*, acquisition_value::text, down_payment::text, financed_amount::text, interest_rate::text, lessor(name)").eq("id", id).eq("is_deleted", false).maybeSingle();
  if (!l) notFound();
  const { data } = await db().from("leasing_installment").select("id, installment_no, due_date, principal::text, interest::text, paid_date, paid_amount::text, payment_ref").eq("leasing_contract_id", id).order("installment_no");
  const rows = data ?? [];
  const t = today();
  const asked = (await searchParams)?.tab ?? "jadwal";
  const tab = ["jadwal", "info", "lampiran"].includes(asked) ? asked : "jadwal";
  const tabs = [{ key: "jadwal", label: "Jadwal Cicilan" }, { key: "info", label: "Info Kontrak & Aset" }, { key: "lampiran", label: "Lampiran" }]
    .map((x) => ({ ...x, href: `/leasing/${id}?tab=${x.key}` }));
  const next = rows.find((r) => !r.paid_date);
  const { data: files } = await db().from("attachment").select("id, file_name").eq("entity_type", "LEASING").eq("entity_id", id).eq("is_deleted", false).order("uploaded_at");
  const can = hasPerm(s, "facility.write");
  const paid = rows.filter((r) => r.paid_date).reduce((a, r) => a.plus(r.principal), new Decimal(0));
  return (
    <>
      <PageHeader crumbs={[{ label: "Leasing", href: "/leasing" }, { label: l.contract_number }]} back="/leasing"
        title={<>{l.contract_number} <span className="font-normal text-ink-2">— {(l.lessor as { name: string }).name}</span></>} meta={<StatusBadge status={l.status} />}
        actions={<><LinkButton href={`/sap/leasing/${id}`} variant="outline">Post to SAP</LinkButton>{can && <ActionDialog trigger={<><Trash2 size={15} /> Hapus</>} triggerVariant="danger" variant="danger" title="Hapus kontrak?" description="Soft delete — ditolak bila sudah ada cicilan terbayar." action={deleteLeasing} hidden={{ id }} confirmLabel="Hapus" />}</>} />
      <div className="mb-5"><Notice tone="yellow">Modul Leasing berbasis ASUMSI — belum divalidasi user.</Notice></div>
      <div className="mb-5 grid gap-4 sm:grid-cols-3">
        <StatCard label="Pembiayaan" value={money(l.financed_amount, 0)} caption={`${l.currency_code} · ${l.tenor_months} bulan`} icon={<Landmark size={20} />} tone="yellow" />
        <StatCard label="Sisa pokok" value={money(new Decimal(l.financed_amount).minus(paid).toString(), 0)} caption={`Sudah dibayar ${money(paid.toString(), 0)}`} icon={<Wallet size={20} />} tone="blue" />
        <StatCard label="Cicilan berikutnya" value={next ? money(new Decimal(next.principal).plus(next.interest).toString(), 0) : "—"} caption={next ? date(next.due_date) : "Lunas"} icon={<CalendarClock size={20} />} tone="purple" />
      </div>
      <Tabs tabs={tabs} active={tab} />
      {tab === "lampiran" && (
        <Card>
          <CardHead title="Lampiran" />
          <CardBody>
            {(files ?? []).length ? (
              <ul className="space-y-2 text-[14px]">{(files ?? []).map((f) => <li key={f.id}><a href={`/api/attachments/${f.id}`} className="text-pama-blue hover:underline"><FileText size={14} className="mr-1 inline" />{f.file_name}</a></li>)}</ul>
            ) : <p className="text-[14px] text-muted">Belum ada lampiran.</p>}
          </CardBody>
        </Card>
      )}
      {tab === "info" && (
      <Card>
        <CardHead title="Informasi Kontrak & Aset" />
        <CardBody>
          <FieldGrid cols={4}>
            <Field label="Aset">{l.asset_description}</Field>
            <Field label="Nomor seri unit">{l.asset_serial}</Field>
            <Field label="Fixed Asset SAP">{l.fixed_asset_number}</Field>
            <Field label="Mulai">{date(l.start_date)}</Field>
            <Field label="Nilai perolehan">{l.currency_code} {money(l.acquisition_value)}</Field>
            <Field label="Uang muka">{money(l.down_payment)}</Field>
            <Field label="Pembiayaan">{money(l.financed_amount)}</Field>
            <Field label="Sisa pokok"><b>{money(new Decimal(l.financed_amount).minus(paid).toString())}</b></Field>
            <Field label="Tenor · rate">{l.tenor_months} bulan · {pct(l.interest_rate, 2)}</Field>
            {l.po_number && <Field label="No. PO">{l.po_number}</Field>}
            {l.unit_count && <Field label="Jumlah unit">{l.unit_count}</Field>}
            {l.ppn_amount && <Field label="PPN">{money(String(l.ppn_amount))}</Field>}
            {l.deposit_amount && <Field label="Deposit">{money(String(l.deposit_amount))}</Field>}
            {l.pjb_number && <Field label="No. PJB">{l.pjb_number}</Field>}
            {l.bast_date && <Field label="Tanggal BAST">{date(l.bast_date)}</Field>}
            {l.location && <Field label="Lokasi">{l.location}</Field>}
            <Field label="Saat lunas">Unit menjadi milik penuh PAMA <Badge tone="yellow">asumsi</Badge></Field>
          </FieldGrid>
        </CardBody>
      </Card>
      )}
      {tab === "jadwal" && (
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
      )}
    </>
  );
}
