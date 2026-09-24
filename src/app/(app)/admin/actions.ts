"use server";

import { requirePermission, requireSession } from "@/lib/session";
import { act, str } from "@/lib/action";
import { JOBS, runJob } from "@/lib/jobs";

/** Hanya System Admin yang menjalankan job & sync user secara manual. */
async function requireSysAdmin() {
  const s = await requireSession();
  if (s.role !== "SYSTEM_ADMIN") throw new Error("Hanya System Admin yang dapat menjalankan job secara manual.");
  return s;
}

export async function syncUsers() {
  await act("/admin/users", async () => {
    const s = await requireSysAdmin();
    return `Sinkronisasi PamaFix: ${await runJob("SyncPamafixUserJob", s)}`;
  });
}

export async function runJobNow(fd: FormData) {
  await act("/admin/jobs", async () => {
    const s = await requireSysAdmin();
    const name = str(fd, "job");
    if (!JOBS[name]) throw new Error("Job tidak dikenal.");
    return `${name}: ${await runJob(name, s)}`;
  });
}

const RETRY: Record<string, string> = {
  SAP_BP: "SyncSapRelatedPartyJob", PAMAFIX_AUTH: "SyncPamafixUserJob", PAMAFIX_PTP: "SyncNoiDrawdownJob",
  SAP_FI: "SyncSapSettlementJob", PAMAFIX_OTC: "SyncPostedInvoiceJob",
};

export async function retryIntegration(fd: FormData) {
  await requirePermission("audit.read");
  await act("/admin/integrations", async () => {
    const s = await requireSysAdmin();
    const job = RETRY[str(fd, "system")];
    if (!job) throw new Error("Integrasi ini tidak mendukung retry manual.");
    return `Retry ${str(fd, "system")}: ${await runJob(job, s)}`;
  });
}
