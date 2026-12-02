import type { Metadata } from "next";
import { pageGuard } from "@/lib/session";
import { db } from "@/lib/supabase/server";
import { PageHeader } from "@/components/ui";
import { CashFacilityForm } from "./form";

export const metadata: Metadata = { title: "Fasilitas Bank Loan Tunai Baru" };

export default async function NewCashFacility() {
  await pageGuard("facility.write");
  const { data: banks } = await db().from("bank").select("id, name").eq("is_deleted", false).eq("is_active", true).order("name");
  return (
    <>
      <PageHeader crumbs={[{ label: "Bank Loan", href: "/bank-loans" }, { label: "Tunai", href: "/bank-loans/cash" }, { label: "Baru" }]} back="/bank-loans/cash" title="Fasilitas Bank Loan Tunai Baru" />
      <CashFacilityForm banks={banks ?? []} />
    </>
  );
}
