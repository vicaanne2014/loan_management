import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { termsAt } from "@/lib/calc/bank";
import { addDays } from "@/lib/calc/engine";
import { facilityFromRow } from "@/lib/data/bank-cash";
import { pageGuard } from "@/lib/session";
import { today } from "@/lib/today";
import { PageHeader } from "@/components/ui";
import { loadDetail } from "../../store";
import { AmendForm } from "./form";

export const metadata: Metadata = { title: "Amandemen Bank Loan Tunai" };

export default async function Amend({ params }: { params: Promise<{ id: string }> }) {
  await pageGuard("facility.write");
  const { id } = await params;
  const d = await loadDetail(id, today());
  if (!d) notFound();
  if (!d.canAmend) redirect(`/bank-loans/cash/${id}?err=${encodeURIComponent("Hanya fasilitas aktif yang dapat diamandemen.")}`);
  const facility = facilityFromRow(d.row).facility;
  const latest = (facility.versions ?? []).map((v) => v.from).sort().at(-1);
  const defaultDate = latest && latest >= today() ? addDays(latest, 1) : today();
  const terms = termsAt(facility, defaultDate);
  return (
    <>
      <PageHeader
        crumbs={[{ label: "Bank Loan", href: "/bank-loans" }, { label: "Tunai", href: "/bank-loans/cash" }, { label: d.agreementNumber, href: `/bank-loans/cash/${id}` }, { label: "Amandemen" }]}
        back={`/bank-loans/cash/${id}`} title={`Amandemen ${d.agreementNumber}`}
      />
      <AmendForm facilityId={id} seen={d.lastAmendmentNo} currency={d.currency} terms={terms} today={defaultDate} closedThrough={d.closedThrough} />
    </>
  );
}
