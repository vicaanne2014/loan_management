import type { Metadata } from "next";
import { pageGuard } from "@/lib/session";
import { db } from "@/lib/supabase/server";
import { PageHeader } from "@/components/ui";
import { NonCashForm } from "./form";

export const metadata: Metadata = { title: "Instrumen Non-Cash Baru" };

export default async function NewNonCash() {
  await pageGuard("facility.write");
  const { data: banks } = await db().from("bank").select("id, name").eq("is_deleted", false).eq("is_active", true).order("name");
  return (
    <>
      <PageHeader crumbs={[{ label: "Bank Loan", href: "/bank-loans" }, { label: "Non-Cash", href: "/bank-loans/noncash" }, { label: "Baru" }]}
        back="/bank-loans/noncash" title="Instrumen Non-Cash Baru (Bank Garansi / LC)" />
      <NonCashForm banks={banks ?? []} />
    </>
  );
}
