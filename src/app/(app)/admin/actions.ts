"use server";

import { requireSession } from "@/lib/session";
import { act } from "@/lib/action";
import { runJob } from "@/lib/jobs";

/** Hanya System Admin yang menjalankan sync user secara manual. */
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
