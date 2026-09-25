import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { FileText, Trash2 } from "lucide-react";
import { pageGuard, hasPerm } from "@/lib/session";
import { db } from "@/lib/supabase/server";
import { listAttachments } from "@/lib/attachments";
import { today } from "@/lib/today";
import { daysBetween } from "@/lib/calc/engine";
import { date, money, NONCASH_TYPE_LABEL } from "@/lib/format";
import { Badge, Card, CardBody, CardHead, Field, FieldGrid, inputCls, Label, Notice, PageHeader, StatusBadge } from "@/components/ui";
import { ActionDialog } from "@/components/ui/client";
import { AuditTimeline } from "@/components/audit-timeline";
import { deleteNonCash, releaseNonCash } from "../../actions";

export const metadata: Metadata = { title: "Detail Instrumen Non-Cash" };

export default async function NonCashDetail({ params }: { params: Promise<{ id: string }> }) {
  const s = await pageGuard("facility.read");
  const { id } = await params;
  const { data: n } = await db().from("bank_noncash_facility").select("*, guarantee_amount::text, bank(name)").eq("id", id).eq("is_deleted", false).maybeSingle();
  if (!n) notFound();
  const atts = await listAttachments([id]);
  const can = hasPerm(s, "facility.write");
  const t = today();
  const days = daysBetween(t, n.expiry_date);
  const active = n.status === "ACTIVE";

  return (
    <>
      <PageHeader crumbs={[{ label: "Bank Loan", href: "/bank-loans" }, { label: "Non-Cash", href: "/bank-loans/noncash" }, { label: n.instrument_number }]}
        back="/bank-loans/noncash"
        title={<>{n.instrument_number} <span className="font-normal text-ink-2">— {(n.bank as { name: string }).name}</span></>}
        meta={<StatusBadge status={n.status} />}
        actions={can && active && (
          <>
            <ActionDialog trigger="Tandai Selesai/Dicairkan" triggerVariant="outline" title="Tandai instrumen selesai?" confirmLabel="Simpan" action={releaseNonCash} hidden={{ id }}>
              <div className="grid gap-3 sm:grid-cols-2">
                <div><Label required>Tanggal</Label><input type="date" name="released_date" defaultValue={t} className={inputCls} /></div>
                <div className="sm:col-span-2"><Label required>Alasan / catatan</Label><input name="reason" className={inputCls} placeholder="Mis. bank garansi berakhir tanpa pencairan / LC dicairkan penuh" /></div>
              </div>
            </ActionDialog>
            <ActionDialog trigger={<><Trash2 size={15} /> Hapus</>} triggerVariant="danger" variant="danger" title="Hapus instrumen?" description="Soft delete." action={deleteNonCash} hidden={{ id }} confirmLabel="Hapus" />
          </>
        )}
      />
      <div className="mb-5">
        <Notice tone="yellow" title="Requirement belum final (ASUMSI) — OQ-27">
          Tidak ada approval gate dan tidak ada perhitungan bunga untuk instrumen non-cash — murni monitoring.
        </Notice>
      </div>
      <div className="grid gap-5 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHead title="Informasi Instrumen" />
          <CardBody>
            <FieldGrid cols={3}>
              <Field label="Bank">{(n.bank as { name: string }).name}</Field>
              <Field label="Jenis"><Badge tone="purple">{NONCASH_TYPE_LABEL[n.instrument_type]}</Badge></Field>
              <Field label="Nilai Jaminan"><b>{n.currency_code} {money(n.guarantee_amount)}</b></Field>
              <Field label="Customer / Beneficiary">{n.beneficiary_name}</Field>
              <Field label="Tanggal Terbit">{date(n.issue_date)}</Field>
              <Field label="Jatuh Tempo">
                {date(n.expiry_date)}
                {active && days < 0 && <Badge tone="red" className="ml-1">Kadaluarsa {-days} hari</Badge>}
                {active && days >= 0 && days < 90 && <Badge tone="yellow" className="ml-1">⚠️ H-{days}</Badge>}
              </Field>
              {n.status === "RELEASED" && (
                <>
                  <Field label="Tanggal Selesai">{date(n.released_date)}</Field>
                  <Field label="Catatan Penyelesaian" className="sm:col-span-2">{n.released_reason}</Field>
                </>
              )}
              {n.notes && <Field label="Catatan" className="sm:col-span-3">{n.notes}</Field>}
              <Field label="Dokumen" className="sm:col-span-3">
                {atts.length ? atts.map((a) => <a key={a.id} href={`/api/attachments/${a.id}`} className="mr-3 text-pama-blue hover:underline"><FileText size={13} className="mr-1 inline" />{a.file_name}</a>) : "—"}
              </Field>
            </FieldGrid>
          </CardBody>
        </Card>
        <Card><CardHead title="Jejak Audit" /><CardBody><AuditTimeline entityType="bank_noncash_facility" entityId={id} limit={10} /></CardBody></Card>
      </div>
    </>
  );
}
