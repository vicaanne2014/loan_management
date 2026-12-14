import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { pageGuard, hasPerm } from "@/lib/session";
import { today } from "@/lib/today";
import { date, money } from "@/lib/format";
import { Badge, Card, CardBody, CardHead, Field, FieldGrid, LinkButton, Notice, PageHeader, StatusBadge } from "@/components/ui";
import { ActionDialog, SubmitButton } from "@/components/ui/client";
import { agreementView } from "@/lib/data/noncash";
import { listDocuments } from "@/lib/draft-documents";
import { NONCASH_TYPE_LABEL, type NonCashType } from "@/lib/noncash-input";
import { DocumentsCard } from "../../documents-card";
import { closeNonCashAgreement, confirmNonCashAgreement, discardNonCashDraft, removeNonCashDocument, uploadNonCashDocument } from "../actions";
import { loadAgreement } from "../store";
import { UsageCard } from "../usage";

export const metadata: Metadata = { title: "Detail Fasilitas Non-Cash" };

export default async function NonCashAgreementDetail({ params }: { params: Promise<{ id: string }> }) {
  const s = await pageGuard("facility.read");
  const { id } = await params;
  const row = await loadAgreement(id);
  if (!row) notFound();
  const v = agreementView(row, today());
  const can = hasPerm(s, "facility.write");
  const documents = await listDocuments("BANK_NONCASH_AGREEMENT", id);
  return (
    <>
      <PageHeader
        crumbs={[{ label: "Bank Loan", href: "/bank-loans" }, { label: "Fasilitas Non-Cash", href: "/bank-loans/noncash-agreements" }, { label: v.agreementNumber }]}
        back="/bank-loans/noncash-agreements" title={<>{v.agreementNumber} <span className="font-normal text-ink-2">— {v.bank}</span></>} meta={<StatusBadge status={v.status} />}
      />
      {can && v.status === "DRAFT" && (
        <div className="mb-5 flex justify-end gap-2">
          <LinkButton href={`/bank-loans/noncash-agreements/${id}/edit`} variant="outline">Ubah</LinkButton>
          <ActionDialog trigger={<>Buang draf</>} triggerVariant="outline" variant="danger" title="Buang draf ini?" action={discardNonCashDraft} hidden={{ id, seen: row.updated_at ?? "" }} confirmLabel="Buang draf"
            description="Draf dibatalkan dan tidak tampil lagi di daftar maupun laporan. Nomor perjanjiannya bisa dipakai lagi. Tindakan ini tidak bisa diurungkan." />
        </div>
      )}
      {v.status === "DRAFT" && (
        <div className="mb-5">
          <Notice tone="yellow" title="Fasilitas masih DRAFT">
            {can ? "Unggah dokumen Borrowing dan BOC pada kartu Lampiran, lalu centang kedua persetujuan untuk mengaktifkan." : "Menunggu persetujuan Borrowing dan BOC dicatat oleh Treasury Admin."}
            {can && (
              <form action={confirmNonCashAgreement} className="mt-3 flex flex-wrap items-center gap-4 text-[14px]">
                <input type="hidden" name="id" value={id} />
                <input type="hidden" name="seen" value={row.updated_at ?? ""} />
                <label className="flex items-center gap-2"><input type="checkbox" name="borrowing_ok" /> Borrowing Approval</label>
                <label className="flex items-center gap-2"><input type="checkbox" name="boc_ok" /> BOC Approval</label>
                <SubmitButton size="sm">Konfirmasi</SubmitButton>
              </form>
            )}
          </Notice>
        </div>
      )}
      {can && v.status === "ACTIVE" && (
        <div className="mb-5 flex justify-end">
          <ActionDialog trigger={<>Tutup fasilitas</>} triggerVariant="outline" variant="danger" title="Tutup fasilitas ini?" action={closeNonCashAgreement} hidden={{ id }} confirmLabel="Tutup fasilitas"
            description="Fasilitas berstatus CLOSED, tidak masuk total plafon aktif dan tidak tampil lagi di Jatuh Tempo. Syaratnya tidak berubah dan tidak bisa dibuka kembali." />
        </div>
      )}
      {v.ended && v.status === "ACTIVE" && <div className="mb-5"><Notice tone="yellow">Periode fasilitas berakhir {date(v.end)}. Periksa perpanjangan atau penutupan fasilitas.</Notice></div>}
      <Card>
        <CardHead title="Ringkasan" sub="Tidak ada bunga maupun commitment fee. Pemakaian dan fee instrumen dicatat di bawah." />
        <CardBody>
          <FieldGrid cols={4}>
            <Field label="Jenis">{NONCASH_TYPE_LABEL[v.type as NonCashType] ?? v.type}</Field>
            <Field label="Plafon"><b>{v.currency} {money(v.plafond)}</b></Field>
            <Field label="Periode">{date(v.start)} – {date(v.end)}</Field>
            <Field label="Sisa hari">{v.ended ? <Badge tone="yellow">Berakhir</Badge> : `${v.daysLeft} hari`}</Field>
            <Field label="Borrowing Approval">{row.borrowing_approval_ok ? <Badge tone="green">Dipenuhi</Badge> : <Badge>Belum</Badge>}</Field>
            <Field label="BOC Approval">{row.boc_approval_ok ? <Badge tone="green">Dipenuhi</Badge> : <Badge>Belum</Badge>}</Field>
            <Field label="Catatan">{row.notes ?? "—"}</Field>
          </FieldGrid>
        </CardBody>
      </Card>
      {v.status !== "DRAFT" && <UsageCard agreementId={id} type={v.type} currency={v.currency} plafond={v.plafond} active={v.status === "ACTIVE" && !v.ended} can={can} />}
      <DocumentsCard facilityId={id} documents={documents} editable={can && v.status === "DRAFT"} upload={uploadNonCashDocument} remove={removeNonCashDocument} />
    </>
  );
}
