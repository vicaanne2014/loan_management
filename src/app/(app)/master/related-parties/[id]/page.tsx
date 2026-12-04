import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Pencil } from "lucide-react";
import { pageGuard, hasPerm } from "@/lib/session";
import { db } from "@/lib/supabase/server";
import { FACILITY_COLS, type Facility } from "@/lib/data/cols";
import { dateTime, PARTY_TYPE_LABEL, SEGMENT_LABEL } from "@/lib/format";
import { Badge, Card, CardBody, CardHead, Field, FieldGrid, LinkButton, PageHeader } from "@/components/ui";
import { ActionDialog } from "@/components/ui/client";
import { AuditTimeline } from "@/components/audit-timeline";
import { setPartyActive } from "../../actions";

export const metadata: Metadata = { title: "Detail Related Party" };

export default async function PartyDetail({ params }: { params: Promise<{ id: string }> }) {
  const s = await pageGuard("master.read");
  const { id } = await params;
  const { data: p } = await db().from("related_party").select("*").eq("id", id).eq("is_deleted", false).maybeSingle();
  if (!p) notFound();
  const { data: facs } = await db().from("v_facility_position").select(FACILITY_COLS).eq("related_party_id", id);
  const facilities = (facs ?? []) as unknown as Facility[];
  const canWrite = hasPerm(s, "master.write");

  return (
    <>
      <PageHeader
        crumbs={[{ label: "Related Party", href: "/master/related-parties" }, { label: p.party_name }]}
        back="/master/related-parties"
        title={p.party_name}
        meta={p.is_active ? <Badge tone="green">Aktif</Badge> : <Badge>Nonaktif</Badge>}
        actions={canWrite && (
          <>
            <LinkButton href={`/master/related-parties/${id}/edit`} variant="primary"><Pencil size={16} /> Lengkapi Atribut</LinkButton>
            {p.is_active ? (
              <ActionDialog trigger="Nonaktifkan" triggerVariant="danger" variant="danger" title="Nonaktifkan related party?"
                description={facilities.some((f) => ["ACTIVE", "DRAFT"].includes(f.status))
                  ? "Related party ini masih memiliki fasilitas aktif/draft — sistem akan menolak penonaktifan."
                  : "Data tidak dihapus; related party tidak dapat dipilih untuk fasilitas baru."}
                action={setPartyActive} hidden={{ id, active: "0", back: `/master/related-parties/${id}` }} confirmLabel="Nonaktifkan" />
            ) : (
              <ActionDialog trigger="Aktifkan kembali" triggerVariant="outline" title="Aktifkan kembali?" action={setPartyActive}
                hidden={{ id, active: "1", back: `/master/related-parties/${id}` }} confirmLabel="Aktifkan" />
            )}
          </>
        )}
      />

      <div className="grid gap-5 xl:grid-cols-3">
        <div className="space-y-5 xl:col-span-2">
          <Card>
            <CardHead title="Identitas (milik SAP)" sub="Tidak dapat diubah di LMS — berubah lewat sinkronisasi SAP" right={<Badge tone="blue">SAP 🔒</Badge>} />
            <CardBody>
              <FieldGrid>
                <Field label="BP Number"><span className="font-mono">{p.sap_party_number}</span></Field>
                <Field label="Nama">{p.party_name}</Field>
                <Field label="NPWP">{p.tax_id}</Field>
                <Field label="Mata Uang">{p.currency_code}</Field>
                <Field label="Alamat" className="sm:col-span-2">{p.address}</Field>
                <Field label="Sinkron terakhir">{dateTime(p.last_synced_at)}{p.missing_in_sap && <Badge tone="red" className="ml-2">Tidak ada di SAP</Badge>}</Field>
              </FieldGrid>
            </CardBody>
          </Card>
          <Card>
            <CardHead title="Atribut LMS" sub="Dilengkapi Treasury — tidak tersedia di SAP" />
            <CardBody>
              <FieldGrid cols={3}>
                <Field label="Singkatan">{p.short_name}</Field>
                <Field label="Segmen">{p.segment ? SEGMENT_LABEL[p.segment] : <Badge tone="yellow">Belum lengkap</Badge>}</Field>
                <Field label="Tipe">{p.party_type ? PARTY_TYPE_LABEL[p.party_type] : <Badge tone="yellow">Belum lengkap</Badge>}</Field>
                <Field label="Kepemilikan">{p.ownership_pct !== null ? `${Number(p.ownership_pct).toLocaleString("id-ID")}%` : "—"}</Field>
                <Field label="Tahun Akuisisi">{p.acquisition_year}</Field>
                <Field label="Perlu invoice settlement">{p.requires_settlement_invoice ? "Ya" : "Tidak"}</Field>
                <Field label="Email PIC (penerima pengingat)" className="sm:col-span-3">
                  {(p.pic_emails as string[]).length ? (p.pic_emails as string[]).map((e) => <Badge key={e} className="mr-1">{e}</Badge>) : <Badge tone="yellow">Belum diisi — pengingat ke perusahaan tidak terkirim</Badge>}
                </Field>
              </FieldGrid>
            </CardBody>
          </Card>
        </div>
        <Card>
          <CardHead title="Riwayat Perubahan" sub="Tercatat otomatis oleh trigger audit" />
          <CardBody><AuditTimeline entityType="related_party" entityId={id} /></CardBody>
        </Card>
      </div>
    </>
  );
}
