import "server-only";
import { db } from "@/lib/supabase/server";
import type { Role } from "@/lib/rbac";

export type Task = { label: string; count: number; href: string; tone: "blue" | "yellow" | "red" | "purple" };

async function count(q: PromiseLike<{ count: number | null }>) {
  return (await q).count ?? 0;
}

/** "Tugas Saya" — isi berbeda per role (spesifikasi §1.4 S1). */
export async function tasksFor(role: Role): Promise<Task[]> {
  const c = db();
  const head = { count: "exact" as const, head: true };
  switch (role) {
    case "TREASURY_ADMIN": {
      const [drafts, returned, incomplete, noi] = await Promise.all([
        count(c.from("loan_transaction").select("id", head).eq("status", "DRAFT").eq("is_deleted", false)),
        count(c.from("loan_transaction").select("id", head).eq("status", "DRAFT").not("return_note", "is", null).eq("is_deleted", false)),
        count(c.from("related_party").select("id", head).eq("is_active", true).eq("is_deleted", false).or("segment.is.null,party_type.is.null")),
        pendingNoi(),
      ]);
      return [
        { label: "Transaksi DRAFT belum diverifikasi", count: drafts, href: "/monitoring/due-dates?tab=draft", tone: "yellow" },
        { label: "Dikembalikan Manager dengan catatan", count: returned, href: "/monitoring/due-dates?tab=draft", tone: "red" },
        { label: "Related party atribut belum lengkap", count: incomplete, href: "/master/related-parties?incomplete=1", tone: "blue" },
        { label: "NOI dari PamaFix PTP siap ditarik", count: noi, href: "/intercompany/facilities?noi=1", tone: "purple" },
      ];
    }
    case "TREASURY_MANAGER": {
      const [verified, closable] = await Promise.all([
        count(c.from("loan_transaction").select("id", head).eq("status", "VERIFIED").eq("is_deleted", false)),
        count(c.from("v_facility_position").select("id", head).eq("status", "ACTIVE").eq("outstanding_amount", 0).gt("total_drawn_amount", 0)),
      ]);
      return [
        { label: "Transaksi VERIFIED menunggu posting", count: verified, href: "/monitoring/due-dates?tab=verified", tone: "yellow" },
        { label: "Fasilitas outstanding nol dapat ditutup", count: closable, href: "/intercompany/facilities?closable=1", tone: "blue" },
      ];
    }
    case "PIC_INVOICE": {
      const [pending, failed, approved] = await Promise.all([
        count(c.from("invoice_interest_queue").select("id", head).eq("status", "PENDING_APPROVAL").eq("is_deleted", false)),
        count(c.from("invoice_interest_queue").select("id", head).eq("status", "FAILED").eq("is_deleted", false)),
        count(c.from("invoice_interest_queue").select("id", head).eq("status", "APPROVED").eq("is_deleted", false)),
      ]);
      return [
        { label: "Tagihan bunga menunggu persetujuan", count: pending, href: "/monitoring/invoice-queue?status=PENDING_APPROVAL", tone: "yellow" },
        { label: "Disetujui, belum dikirim ke OTC", count: approved, href: "/monitoring/invoice-queue?status=APPROVED", tone: "blue" },
        { label: "Gagal terkirim — perlu kirim ulang", count: failed, href: "/monitoring/invoice-queue?status=FAILED", tone: "red" },
      ];
    }
    case "SYSTEM_ADMIN": {
      const since = new Date(Date.now() - 24 * 3600_000).toISOString();
      const [intg, jobs, users] = await Promise.all([
        count(c.from("integration_log").select("id", head).eq("success", false)),
        count(c.from("job_run").select("id", head).eq("status", "FAILED").gte("started_at", since)),
        unsyncedUsers(),
      ]);
      return [
        { label: "Integrasi gagal", count: intg, href: "/admin/integrations?status=failed", tone: "red" },
        { label: "Job gagal 24 jam terakhir", count: jobs, href: "/admin/jobs", tone: "yellow" },
        { label: "User PamaFix belum tersinkron", count: users, href: "/admin/users", tone: "purple" },
      ];
    }
    default:
      return [];
  }
}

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

export async function unsyncedUsers(): Promise<number> {
  const [{ data: ext }, { data: app }] = await Promise.all([
    db().from("ext_pamafix_user").select("pamafix_user_id").eq("is_active", true),
    db().from("app_user").select("pamafix_user_id"),
  ]);
  const have = new Set((app ?? []).map((a) => a.pamafix_user_id));
  return (ext ?? []).filter((e) => !have.has(e.pamafix_user_id)).length;
}
