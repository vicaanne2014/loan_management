import type { Metadata } from "next";
import { pageGuard } from "@/lib/session";
import { db } from "@/lib/supabase/server";
import { PageHeader } from "@/components/ui";
import { BankLoanForm } from "./form";

export const metadata: Metadata = { title: "Bank Loan Baru" };

export default async function NewBankLoan() {
  await pageGuard("facility.write");
  const { data: banks } = await db().from("bank").select("id, name").eq("is_deleted", false).eq("is_active", true).order("name");
  return (
    <>
      <PageHeader crumbs={[{ label: "Bank Loan", href: "/bank-loans" }, { label: "Baru" }]} back="/bank-loans" title="Bank Loan Baru" />
      <BankLoanForm banks={banks ?? []} />
    </>
  );
}
