"use server";

import { db } from "@/lib/supabase/server";
import { requirePermission } from "@/lib/session";
import { act, str } from "@/lib/action";

export async function recordSapPosting(fd: FormData) {
  const s = await requirePermission("facility.write");
  const back = str(fd, "back");
  await act(back.startsWith("/") && !back.startsWith("//") ? back : "/accrual", async () => {
    const journal = str(fd, "journal_number");
    if (!journal) throw new Error("Nomor jurnal wajib diisi.");
    const { error } = await db().from("sap_posting").insert({ ref_key: str(fd, "ref_key"), kind: str(fd, "kind"), payload: JSON.parse(str(fd, "payload")), journal_number: journal, created_by: s.user.id });
    if (error) throw new Error(/duplicate|unique/i.test(error.message) ? "Kiriman ini sudah punya nomor jurnal." : error.message);
    return `Nomor jurnal ${journal} disimpan.`;
  });
}
