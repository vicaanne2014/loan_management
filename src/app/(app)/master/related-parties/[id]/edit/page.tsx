import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { pageGuard } from "@/lib/session";
import { db } from "@/lib/supabase/server";
import { Card, CardBody, inputCls, Label, LinkButton, PageHeader, SectionTitle } from "@/components/ui";
import { SubmitButton } from "@/components/ui/client";
import { OwnershipFields } from "./ownership-fields";
import { updatePartyAttributes } from "../../../actions";

export const metadata: Metadata = { title: "Lengkapi Related Party" };

export default async function EditParty({ params }: { params: Promise<{ id: string }> }) {
  await pageGuard("master.write");
  const { id } = await params;
  const { data: p } = await db().from("related_party").select("*").eq("id", id).eq("is_deleted", false).maybeSingle();
  if (!p) notFound();
  const { data: cfg } = await db().from("system_configuration").select("config_key, config_value").in("config_key", ["OWNERSHIP_SUBSIDIARY_MIN", "OWNERSHIP_ASSOCIATE_MIN"]).order("effective_from", { ascending: false });
  const sub = Number(cfg?.find((c) => c.config_key === "OWNERSHIP_SUBSIDIARY_MIN")?.config_value ?? 50);
  const asc = Number(cfg?.find((c) => c.config_key === "OWNERSHIP_ASSOCIATE_MIN")?.config_value ?? 20);

  return (
    <>
      <PageHeader crumbs={[{ label: "Related Party", href: "/master/related-parties" }, { label: p.party_name, href: `/master/related-parties/${id}` }, { label: "Lengkapi" }]}
        back={`/master/related-parties/${id}`} title="Lengkapi Related Party" />
      <Card className="max-w-[880px]">
        <CardBody className="pt-6">
          <form action={updatePartyAttributes} className="space-y-6">
            <input type="hidden" name="id" value={id} />
            <SectionTitle sub="Nomor SAP adalah kunci pencocokan sinkronisasi dan tidak dapat diubah.">Identitas — milik SAP</SectionTitle>
            <div className="grid gap-4 sm:grid-cols-2">
              <div><Label>Nomor Related Party (SAP)</Label><input className={inputCls} value={p.sap_party_number} readOnly /></div>
              <div><Label>Nama Related Party</Label><input className={inputCls} value={p.party_name} readOnly /></div>
              <div><Label>NPWP</Label><input className={inputCls} value={p.tax_id ?? ""} readOnly /></div>
              <div><Label>Mata Uang</Label><input className={inputCls} value={p.currency_code} readOnly /></div>
            </div>

            <SectionTitle sub="Atribut yang tidak ada di SAP — dilengkapi Treasury.">Klasifikasi</SectionTitle>
            <OwnershipFields
              subMin={sub} ascMin={asc}
              initial={{ segment: p.segment ?? "", party_type: p.party_type ?? "", ownership_pct: p.ownership_pct?.toString() ?? "" }}
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <div><Label htmlFor="short_name">Singkatan</Label><input id="short_name" name="short_name" className={inputCls} defaultValue={p.short_name ?? ""} placeholder="KPP" /></div>
              <div><Label htmlFor="acquisition_year">Tahun Akuisisi</Label><input id="acquisition_year" name="acquisition_year" type="number" min={1900} max={2100} className={inputCls} defaultValue={p.acquisition_year ?? ""} /></div>
            </div>

            <SectionTitle>Kontak & Pengaturan</SectionTitle>
            <div>
              <Label htmlFor="pic_emails" hint="pisahkan dengan koma">Email PIC</Label>
              <textarea id="pic_emails" name="pic_emails" rows={2} className={`${inputCls} h-auto py-2`} defaultValue={(p.pic_emails as string[]).join(", ")} />
              <p className="mt-1 text-[12.5px] text-muted">Penerima email pengingat jatuh tempo (R1, R2, R3). Perusahaan tidak punya akses login ke LMS — email adalah satu-satunya kanal.</p>
            </div>
            <label className="flex items-start gap-2 text-[14px]">
              <input type="checkbox" name="requires_settlement_invoice" defaultChecked={p.requires_settlement_invoice} className="mt-1" />
              <span>Perlu invoice settlement dari PAMA<span className="block text-[12.5px] text-muted">Centang bila related party ini memerlukan invoice formal saat melunasi pokok.</span></span>
            </label>
            <div className="flex justify-end gap-2 border-t border-line pt-5">
              <LinkButton href={`/master/related-parties/${id}`} variant="outline">Batal</LinkButton>
              <SubmitButton>Simpan</SubmitButton>
            </div>
          </form>
        </CardBody>
      </Card>
    </>
  );
}
