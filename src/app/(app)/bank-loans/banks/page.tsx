import type { Metadata } from "next";
import { pageGuard, hasPerm } from "@/lib/session";
import { MasterList } from "@/components/master-list";

export const metadata: Metadata = { title: "Bank List" };

export default async function Banks() {
  const s = await pageGuard("master.read");
  return <MasterList table="bank" title="Bank List" crumb="Master Data" canWrite={hasPerm(s, "master.write")} usedBy="Bank Loan" />;
}
