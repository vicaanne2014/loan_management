import type { Metadata } from "next";
import { pageGuard } from "@/lib/session";
import { db } from "@/lib/supabase/server";
import { PageHeader } from "@/components/ui";
import { NonCashAgreementForm } from "../form";

export const metadata: Metadata = { title: "Fasilitas Non-Cash Baru" };

export default async function NewNonCashAgreement() {
  await pageGuard("facility.write");
  const { data: banks } = await db().from("bank").select("id, name").eq("is_deleted", false).eq("is_active", true).order("name");
  return (
    <>
      <PageHeader
        crumbs={[{ label: "Bank Loan", href: "/bank-loans" }, { label: "Fasilitas Non-Cash", href: "/bank-loans/noncash-agreements" }, { label: "Baru" }]}
        back="/bank-loans/noncash-agreements" title="Fasilitas Non-Cash Baru"
      />
      <NonCashAgreementForm banks={banks ?? []} />
    </>
  );
}
