import { Check, CornerUpLeft, Send, X } from "lucide-react";
import { db } from "@/lib/supabase/server";
import { dateTime } from "@/lib/format";
import { ROLE_LABEL, isRole } from "@/lib/rbac";
import { cx, Empty } from "@/components/ui";

const LABEL: Record<string, string> = {
  CREATE: "Dibuat", MIGRATE: "Migrasi kertas kerja", VERIFY: "Diverifikasi", POST: "Diposting", RETURN: "Dikembalikan (revise)",
  REVERSE: "Reversal", DELETE_DRAFT: "Draft dihapus", GENERATE: "Dibuat otomatis", APPROVE: "Disetujui", REJECT: "Ditolak",
  SUBMIT_OTC: "Dikirim ke PamaFix OTC", OTC_POSTED: "Posted di PamaFix OTC", RESUBMIT: "Kirim ulang", SUBMIT_FAILED: "Gagal kirim",
  GATE_BORROWING: "Borrowing Approval dipenuhi", GATE_BOC: "BoC Approval dipenuhi", ACTIVATE: "Fasilitas diaktifkan",
  CANCEL: "Draft dibatalkan", CLOSE: "Fasilitas ditutup", EXPIRE: "Kadaluarsa", AMEND: "Amandemen", DELETE: "Dihapus",
};

function roleText(r: unknown): string {
  if (isRole(r)) return ` · ${ROLE_LABEL[r]}`;
  return r === "SYSTEM" ? " · Sistem" : "";
}

/** Kartu "Status" PamaFix: timeline log approval — siapa, kapan, catatan, status. */
export async function ApprovalTimeline({ entityType, entityId }: { entityType: string; entityId: string }) {
  const { data } = await db().from("approval_log").select("*").eq("entity_type", entityType).eq("entity_id", entityId).order("created_at");
  const rows = data ?? [];
  if (!rows.length) return <Empty title="Belum ada riwayat" />;
  return (
    <ol className="space-y-0">
      {rows.map((r, i) => {
        const bad = ["REJECT", "REVERSE", "SUBMIT_FAILED", "CANCEL", "DELETE_DRAFT"].includes(r.action);
        const back = r.action === "RETURN";
        const Icon = bad ? X : back ? CornerUpLeft : r.action.includes("SUBMIT") ? Send : Check;
        return (
          <li key={r.id} className="relative flex gap-4 pb-6 last:pb-0">
            {i < rows.length - 1 && <span className="absolute left-[19px] top-10 h-[calc(100%-32px)] w-px bg-pama-blue/40" />}
            <span className={cx("grid size-10 shrink-0 place-items-center rounded-full",
              bad ? "bg-pama-red-50 text-pama-red" : back ? "bg-pama-yellow-50 text-pama-yellow-700" : "bg-pama-blue-50 text-pama-blue")}>
              <Icon size={18} />
            </span>
            <div className="min-w-0 pt-1.5">
              <div className="text-[15.5px] text-ink">
                {LABEL[r.action] ?? r.action}
                <span className="ml-2 text-[13px] text-muted">{dateTime(r.created_at)}</span>
              </div>
              <div className="text-[13.5px] text-ink-2">
                {r.actor_name ?? "Sistem"}{roleText(r.actor_role)}
                {r.from_status && r.to_status && <span className="text-muted"> · {r.from_status} → {r.to_status}</span>}
              </div>
              {r.notes && <div className={cx("mt-1 text-[13.5px]", bad ? "text-pama-red" : back ? "text-pama-yellow-700" : "text-ink-2")}>{r.notes}</div>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
