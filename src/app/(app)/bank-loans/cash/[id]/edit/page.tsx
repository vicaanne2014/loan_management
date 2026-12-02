import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { cashFormValues, type CashDraftRow } from "@/lib/data/draft-values";
import { pageGuard } from "@/lib/session";
import { db, must } from "@/lib/supabase/server";
import { PageHeader } from "@/components/ui";
import { CashFacilityForm } from "../../new/form";
import { loadFacilityRow } from "../../store";

export const metadata: Metadata = { title: "Ubah Draf Bank Loan Tunai" };

export default async function EditCashDraft({ params }: { params: Promise<{ id: string }> }) {
  await pageGuard("facility.write");
  const { id } = await params;
  const row = (await loadFacilityRow(id)) as CashDraftRow | null;
  if (!row) notFound();
  if (row.status !== "DRAFT") redirect(`/bank-loans/cash/${id}?err=${encodeURIComponent("Hanya draf yang bisa diubah.")}`);
  const banks = (must(await db().from("bank").select("id, name, is_active").eq("is_deleted", false).order("name"), "bank") ?? []) as { id: string; name: string; is_active: boolean }[];
  return (
    <>
      <PageHeader
        crumbs={[{ label: "Bank Loan", href: "/bank-loans" }, { label: "Tunai", href: "/bank-loans/cash" }, { label: row.agreement_number, href: `/bank-loans/cash/${id}` }, { label: "Ubah" }]}
        back={`/bank-loans/cash/${id}`} title={`Ubah draf ${row.agreement_number}`}
      />
      <CashFacilityForm banks={banks.filter((b) => b.is_active || b.id === row.bank_id)} edit={{ id, seen: row.updated_at ?? "", values: cashFormValues(row) }} />
    </>
  );
}
