import "server-only";
import { db } from "@/lib/supabase/server";

export async function pendingNoi(): Promise<number> {
  const { data: nois } = await db().from("ext_pamafix_noi").select("noi_number").eq("status", "VERIFIED_WAITING_PAYMENT");
  if (!nois?.length) return 0;
  const { data: used } = await db()
    .from("loan_transaction")
    .select("external_ref")
    .in("external_ref", nois.map((n) => n.noi_number))
    .eq("is_deleted", false);
  return nois.length - (used?.length ?? 0);
}
