import type { Metadata } from "next";
import { pageGuard, hasPerm } from "@/lib/session";
import { MasterList } from "@/components/master-list";

export const metadata: Metadata = { title: "Master Lembaga Leasing" };

export default async function Lessors() {
  const s = await pageGuard("master.read");
  return <MasterList table="lessor" title="Master Lembaga Leasing" crumb="Master Data" canWrite={hasPerm(s, "master.write")} usedBy="Kontrak Leasing" />;
}
