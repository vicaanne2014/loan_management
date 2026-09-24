import type { Metadata } from "next";
import { pageGuard } from "@/lib/session";
import { db } from "@/lib/supabase/server";
import { PageHeader } from "@/components/ui";
import { LeasingForm } from "./form";

export const metadata: Metadata = { title: "Kontrak Leasing Baru" };

export default async function NewLeasing() {
  await pageGuard("facility.write");
  const { data } = await db().from("lessor").select("id, name").eq("is_deleted", false).eq("is_active", true).order("name");
  return (
    <>
      <PageHeader crumbs={[{ label: "Leasing", href: "/leasing" }, { label: "Baru" }]} back="/leasing" title="Kontrak Leasing Baru" />
      <LeasingForm lessors={data ?? []} />
    </>
  );
}
