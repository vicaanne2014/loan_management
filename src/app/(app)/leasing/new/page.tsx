import type { Metadata } from "next";
import { pageGuard } from "@/lib/session";
import { db } from "@/lib/supabase/server";
import { optional } from "@/lib/optional";
import { PageHeader } from "@/components/ui";
import { MigrationNotice } from "@/components/migration-notice";
import { LeasingForm } from "./form";

export const metadata: Metadata = { title: "Kontrak Leasing Baru" };

export default async function NewLeasing() {
  await pageGuard("facility.write");
  const { data } = await db().from("lessor").select("id, name").eq("is_deleted", false).eq("is_active", true).order("name");
  const master = await optional<{ id: string; agreement_number: string; currency_code: string }>(
    db().from("leasing_agreement").select("id, agreement_number, currency_code").eq("status", "ACTIVE").order("agreement_number"));
  const agreements = master.ready ? master.rows.map((a) => ({ id: a.id, label: `${a.agreement_number} (${a.currency_code})` })) : null;
  return (
    <>
      <PageHeader crumbs={[{ label: "Leasing", href: "/leasing" }, { label: "Baru" }]} back="/leasing" title="Kontrak Leasing Baru" />
      {!master.ready && <MigrationNotice what="Master agreement dan approval leasing" />}
      <LeasingForm lessors={data ?? []} agreements={agreements} />
    </>
  );
}
