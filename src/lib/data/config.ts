import "server-only";
import { db } from "@/lib/supabase/server";
import { today } from "@/lib/today";

export type ConfigRow = {
  id: string;
  config_key: string;
  config_value: string;
  data_type: string;
  category: string;
  description: string;
  effective_from: string;
  reason: string | null;
  created_at: string;
  created_by: string | null;
};

/** Nilai parameter yang berlaku pada tanggal `asOf` (perubahan berlaku prospektif). */
export async function getConfig(key: string, asOf = today()): Promise<string> {
  const { data } = await db()
    .from("system_configuration")
    .select("config_value")
    .eq("config_key", key)
    .lte("effective_from", asOf)
    .order("effective_from", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!data) throw new Error(`Parameter ${key} belum dikonfigurasi (Master → Konfigurasi Sistem).`);
  return data.config_value;
}

export async function getConfigs(keys: string[], asOf = today()): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  await Promise.all(keys.map(async (k) => (out[k] = await getConfig(k, asOf))));
  return out;
}

/** Semua parameter: nilai berlaku hari ini + riwayat. */
export async function listConfig() {
  const { data } = await db().from("system_configuration").select("*").order("config_key").order("effective_from", { ascending: false });
  const rows = (data ?? []) as ConfigRow[];
  const t = today();
  const current = new Map<string, ConfigRow>();
  const upcoming = new Map<string, ConfigRow>();
  for (const r of rows) {
    if (r.effective_from <= t && !current.has(r.config_key)) current.set(r.config_key, r);
    if (r.effective_from > t && !upcoming.has(r.config_key)) upcoming.set(r.config_key, r);
  }
  return { rows, current: [...current.values()], upcoming };
}
