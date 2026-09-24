import type { Metadata } from "next";
import { pageGuard, hasPerm } from "@/lib/session";
import { MasterList } from "@/components/master-list";

export const metadata: Metadata = { title: "Master Bank" };

export default async function Banks() {
  const s = await pageGuard("master.read");
  return <MasterList table="bank" title="Master Bank" crumb="Bank Loan" canWrite={hasPerm(s, "master.write")} usedBy="Bank Loan" />;
}
