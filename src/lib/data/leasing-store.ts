import "server-only";
import { db } from "@/lib/supabase/server";
import { LEASING_SELECT, leasingView, type LeasingRow } from "./leasing";

export async function listLeasing(asOf: string) {
  const { data, error } = await db().from("leasing_contract").select(LEASING_SELECT).eq("is_deleted", false);
  if (error) throw new Error(error.message);
  return ((data ?? []) as unknown as LeasingRow[]).map((r) => leasingView(r, asOf));
}
