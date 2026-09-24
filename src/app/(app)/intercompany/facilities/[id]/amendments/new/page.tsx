import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { pageGuard } from "@/lib/session";
import { getFacility } from "@/lib/data/txn";
import { getConfig } from "@/lib/data/config";
import { today } from "@/lib/today";
import { PageHeader } from "@/components/ui";
import { AmendmentForm } from "./amendment-form";

export const metadata: Metadata = { title: "Amandemen" };

export default async function NewAmendment({ params }: { params: Promise<{ id: string }> }) {
  await pageGuard("facility.write");
  const { id } = await params;
  const f = await getFacility(id);
  if (!f) notFound();
  return (
    <>
      <PageHeader crumbs={[{ label: f.agreement_number, href: `/intercompany/facilities/${id}?tab=amandemen` }, { label: `Amandemen ke-${f.current_amendment_no + 1}` }]}
        back={`/intercompany/facilities/${id}?tab=amandemen`} title={`Amandemen ke-${f.current_amendment_no + 1} — ${f.agreement_number}`} />
      <AmendmentForm
        facility={{ id, ccy: f.currency_code, plafond: f.plafond_amount, outstanding: f.outstanding_amount, end: f.end_date, margin: f.margin_rate, benchmark: f.benchmark_type, status: f.status }}
        policyText={await getConfig("AD_PAMA_POPUP_TEXT")}
        todayIso={today()}
      />
    </>
  );
}
