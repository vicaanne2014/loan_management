import { db } from "@/lib/supabase/server";
import { dateTime } from "@/lib/format";
import { Empty } from "@/components/ui";

const HIDE = new Set(["id", "created_at", "created_by", "updated_at", "updated_by", "calc_trace", "is_deleted", "tranche_id"]);

function show(v: unknown): string {
  if (v === null || v === undefined || v === "") return "—";
  if (Array.isArray(v)) return v.join(", ") || "—";
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

/** Riwayat perubahan dari audit_log (trigger database — AM-9). */
export async function AuditTimeline({ entityType, entityId, limit = 30 }: { entityType: string; entityId: string; limit?: number }) {
  const { data } = await db().from("audit_log").select("*").eq("entity_type", entityType).eq("entity_id", entityId).order("created_at", { ascending: false }).limit(limit);
  const rows = data ?? [];
  if (!rows.length) return <Empty title="Belum ada perubahan tercatat">Data hasil seeder dimuat tanpa jejak; perubahan berikutnya tercatat otomatis.</Empty>;
  return (
    <ol className="relative space-y-5 border-l border-line pl-5">
      {rows.map((r) => {
        const changes = (r.changes ?? {}) as Record<string, { old: unknown; new: unknown } | unknown>;
        const entries = Object.entries(changes).filter(([k]) => !HIDE.has(k));
        return (
          <li key={r.id} className="relative">
            <span className="absolute -left-[27px] top-0.5 grid size-3.5 place-items-center rounded-full border-2 border-white bg-pama-blue" />
            <div className="text-[13.5px] font-medium text-ink">
              {r.action === "INSERT" ? "Dibuat" : r.action === "UPDATE" ? "Diubah" : r.action} oleh {r.actor_name ?? "Sistem"}
            </div>
            <div className="text-[12px] text-muted">{dateTime(r.created_at)}</div>
            {r.action === "UPDATE" && entries.length > 0 && (
              <ul className="mt-1.5 space-y-0.5 text-[12.5px]">
                {entries.slice(0, 8).map(([k, v]) => {
                  const c = v as { old: unknown; new: unknown };
                  return (
                    <li key={k} className="text-ink-2">
                      <span className="font-mono text-[11.5px] text-muted">{k}</span>: <s className="text-muted">{show(c.old)}</s> → <b className="text-ink">{show(c.new)}</b>
                    </li>
                  );
                })}
              </ul>
            )}
          </li>
        );
      })}
    </ol>
  );
}
