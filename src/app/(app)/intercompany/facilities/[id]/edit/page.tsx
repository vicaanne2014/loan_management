import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import Decimal from "decimal.js";
import { pageGuard } from "@/lib/session";
import { db } from "@/lib/supabase/server";
import { getFacility } from "@/lib/data/txn";
import { Card, CardBody, cx, inputCls, Label, LinkButton, PageHeader, SectionTitle } from "@/components/ui";
import { SubmitButton } from "@/components/ui/client";
import { updateFacilityDraft } from "../../../actions";

export const metadata: Metadata = { title: "Ubah Draft Fasilitas" };

export default async function EditFacility({ params }: { params: Promise<{ id: string }> }) {
  await pageGuard("facility.write");
  const { id } = await params;
  const f = await getFacility(id);
  if (!f) notFound();
  if (f.status !== "DRAFT") redirect(`/intercompany/facilities/${id}?err=${encodeURIComponent("Fasilitas aktif diubah lewat Amandemen.")}`);
  const { data: parties } = await db().from("related_party").select("id, party_name").eq("is_active", true).eq("is_deleted", false).order("party_name");
  return (
    <>
      <PageHeader crumbs={[{ label: f.agreement_number, href: `/intercompany/facilities/${id}` }, { label: "Ubah draft" }]} back={`/intercompany/facilities/${id}`} title="Ubah Draft Fasilitas" />
      <Card className="max-w-[900px]">
        <CardBody className="pt-6">
          <form action={updateFacilityDraft} className="space-y-5">
            <input type="hidden" name="id" value={id} />
            <SectionTitle>Identitas</SectionTitle>
            <div className="grid gap-4 sm:grid-cols-2">
              <div><Label required>Nomor Perjanjian</Label><input name="agreement_number" defaultValue={f.agreement_number} className={inputCls} /></div>
              <div><Label required>Related Party</Label>
                <select name="related_party_id" defaultValue={f.related_party_id} className={inputCls}>{(parties ?? []).map((p) => <option key={p.id} value={p.id}>{p.party_name}</option>)}</select></div>
            </div>
            <SectionTitle>Nilai, Periode & Bunga</SectionTitle>
            <div className="grid gap-4 sm:grid-cols-3">
              <div><Label required>Mata Uang</Label><select name="currency_code" defaultValue={f.currency_code} className={inputCls}><option>USD</option><option>IDR</option></select></div>
              <div><Label required>Plafon</Label><input name="plafond_amount" defaultValue={f.plafond_amount} className={cx(inputCls, "num text-right")} /></div>
              <div><Label required>Jenis</Label><select name="facility_type" defaultValue={f.facility_type} className={inputCls}><option value="REVOLVING">Revolving</option><option value="TERM_LOAN">Term Loan</option></select></div>
              <div><Label required>Mulai</Label><input type="date" name="start_date" defaultValue={f.start_date} className={inputCls} /></div>
              <div><Label required>Akhir</Label><input type="date" name="end_date" defaultValue={f.end_date} className={inputCls} /></div>
              <div><Label required>Periode bunga (bulan)</Label><input name="interest_period_months" defaultValue={f.interest_period_months} className={inputCls} /></div>
              <div><Label required>Benchmark</Label><select name="benchmark_type" defaultValue={f.benchmark_type} className={inputCls}><option value="TERM_SOFR">Term SOFR</option><option value="INDONIA">INDONIA</option></select></div>
              <div><Label required hint="persen">Margin</Label><input name="margin_pct" defaultValue={new Decimal(f.margin_rate).times(100).toString()} className={cx(inputCls, "num text-right")} /></div>
            </div>
            <div><Label>Catatan</Label><textarea name="notes" defaultValue={f.notes ?? ""} rows={2} className={cx(inputCls, "h-auto py-2")} /></div>
            <div className="flex justify-end gap-2 border-t border-line pt-5">
              <LinkButton href={`/intercompany/facilities/${id}`} variant="outline">Batal</LinkButton>
              <SubmitButton>Simpan</SubmitButton>
            </div>
          </form>
        </CardBody>
      </Card>
    </>
  );
}
