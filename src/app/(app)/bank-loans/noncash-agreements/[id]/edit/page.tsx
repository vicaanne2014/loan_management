import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { nonCashFormValues } from "@/lib/data/draft-values";
import { pageGuard } from "@/lib/session";
import { db, must } from "@/lib/supabase/server";
import { PageHeader } from "@/components/ui";
import { NonCashAgreementForm } from "../../form";
import { loadAgreement } from "../../store";

export const metadata: Metadata = { title: "Ubah Draf Fasilitas Non-Cash" };

export default async function EditNonCashDraft({ params }: { params: Promise<{ id: string }> }) {
  await pageGuard("facility.write");
  const { id } = await params;
  const row = await loadAgreement(id);
  if (!row) notFound();
  if (row.status !== "DRAFT") redirect(`/bank-loans/noncash-agreements/${id}?err=${encodeURIComponent("Hanya draf yang bisa diubah.")}`);
  const banks = (must(await db().from("bank").select("id, name, is_active").eq("is_deleted", false).order("name"), "bank") ?? []) as { id: string; name: string; is_active: boolean }[];
  return (
    <>
      <PageHeader
        crumbs={[
          { label: "Bank Loan", href: "/bank-loans" }, { label: "Fasilitas Non-Cash", href: "/bank-loans/noncash-agreements" },
          { label: row.agreement_number, href: `/bank-loans/noncash-agreements/${id}` }, { label: "Ubah" },
        ]}
        back={`/bank-loans/noncash-agreements/${id}`} title={`Ubah draf ${row.agreement_number}`}
      />
      <NonCashAgreementForm banks={banks.filter((b) => b.is_active || b.id === row.bank_id)} edit={{ id, seen: row.updated_at ?? "", values: nonCashFormValues(row) }} />
    </>
  );
}
