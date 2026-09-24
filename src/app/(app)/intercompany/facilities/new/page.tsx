import type { Metadata } from "next";
import { pageGuard } from "@/lib/session";
import { db } from "@/lib/supabase/server";
import { getConfig } from "@/lib/data/config";
import { today } from "@/lib/today";
import { PageHeader } from "@/components/ui";
import { FacilityWizard } from "./wizard";

export const metadata: Metadata = { title: "Fasilitas Baru" };

export default async function NewFacilityPage() {
  await pageGuard("facility.write");
  const { data: parties } = await db().from("related_party").select("id, party_name, short_name, sap_party_number, currency_code, segment, party_type")
    .eq("is_active", true).eq("is_deleted", false).order("party_name");
  const policy = await getConfig("AD_PAMA_POPUP_TEXT");
  const { count } = await db().from("loan_facility").select("id", { count: "exact", head: true }).like("agreement_number", `ICL-%-${today().slice(0, 4)}-%`);
  return (
    <>
      <PageHeader crumbs={[{ label: "Fasilitas", href: "/intercompany/facilities" }, { label: "Fasilitas Baru" }]} back="/intercompany/facilities" title="Fasilitas Baru" />
      <FacilityWizard
        draftKey={crypto.randomUUID()}
        parties={(parties ?? []).map((p) => ({ ...p, complete: !!p.segment && !!p.party_type }))}
        policyText={policy}
        seq={(count ?? 0) + 1}
        year={today().slice(0, 4)}
        todayIso={today()}
      />
    </>
  );
}
