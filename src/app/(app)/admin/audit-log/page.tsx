import type { Metadata } from "next";
import { Suspense } from "react";
import { Download } from "lucide-react";
import { pageGuard } from "@/lib/session";
import { db } from "@/lib/supabase/server";
import { dateTime } from "@/lib/format";
import { Badge, Card, cx, Empty, inputCls, Notice, PageHeader, Pager, TableWrap } from "@/components/ui";
import { FilterSelect } from "@/components/ui/client";

export const metadata: Metadata = { title: "Jejak Audit" };
const PAGE = 50;
const HIDE = new Set(["updated_at", "updated_by", "calc_trace", "tranche_id"]);

export default async function AuditLog({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await pageGuard("audit.read");
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page) || 1);
  let q = db().from("audit_log").select("*", { count: "exact" });
  if (sp.entity) q = q.eq("entity_type", sp.entity);
  if (sp.action) q = q.eq("action", sp.action);
  if (sp.who) q = q.ilike("actor_name", `%${sp.who}%`);
  if (sp.from) q = q.gte("created_at", sp.from);
  if (sp.to) q = q.lte("created_at", sp.to + "T23:59:59");
  if (sp.q) q = q.ilike("entity_id", `%${sp.q}%`);
  const { data, count } = await q.order("created_at", { ascending: false }).range((page - 1) * PAGE, page * PAGE - 1);
  const rows = data ?? [];
  const qs = (p: Record<string, string>) => "/admin/audit-log?" + new URLSearchParams({ ...Object.fromEntries(Object.entries(sp).filter(([k, v]) => v && k !== "page") as [string, string][]), ...p }).toString();
  const entities = ["LOGIN", "loan_facility", "loan_transaction", "related_party", "reference_rate", "system_configuration", "facility_amendment", "facility_approval", "attachment", "invoice_interest_queue", "reminder_rule", "bank_loan", "bank_repayment_schedule", "leasing_contract", "external_facility"];

  return (
    <>
      <PageHeader crumbs={[{ label: "Administrasi" }, { label: "Jejak Audit" }]} title="Jejak Audit"
        actions={<a href={`/api/export/report/RPT-13?from=${sp.from ?? "2020-01-01"}&to=${sp.to ?? "2099-12-31"}`} className="inline-flex h-10 items-center gap-2 rounded-lg border border-line-strong bg-white px-4 text-[14px] hover:bg-canvas"><Download size={16} /> Download</a>} />
      <div className="mb-5"><Notice tone="blue">Dicatat otomatis oleh trigger basis data (AM-9) — bukan kode manual, sehingga tidak ada perubahan yang lolos. Tidak dapat diubah atau dihapus oleh siapa pun, termasuk System Admin.</Notice></div>
      <Card className="p-5">
        <form className="mb-4 flex flex-wrap items-end gap-3" action="/admin/audit-log">
          <Suspense>
            <FilterSelect name="entity" label="Entitas" options={entities.map((e) => ({ value: e, label: e }))} />
            <FilterSelect name="action" label="Aksi" options={["INSERT", "UPDATE", "DELETE", "SOFT_DELETE", "LOGIN_SUCCESS", "LOGIN_FAILED", "ROLE_SELECTED", "LOGOUT", "PAYMENT", "PAYMENT_REVERSED"].map((a) => ({ value: a, label: a }))} />
          </Suspense>
          <input name="who" defaultValue={sp.who} placeholder="Nama user" className={cx(inputCls, "w-44")} />
          <input name="q" defaultValue={sp.q} placeholder="ID entitas" className={cx(inputCls, "w-44")} />
          <input type="date" name="from" defaultValue={sp.from} className={cx(inputCls, "w-auto")} />
          <input type="date" name="to" defaultValue={sp.to} className={cx(inputCls, "w-auto")} />
          {sp.entity && <input type="hidden" name="entity" value={sp.entity} />}
          {sp.action && <input type="hidden" name="action" value={sp.action} />}
          <button className="h-10 rounded-lg border border-line-strong px-4 text-[14px] hover:bg-canvas">Terapkan</button>
        </form>
        <TableWrap className="border-0">
          <table className="tbl text-[13px]">
            <thead><tr><th>Waktu</th><th>Siapa</th><th>Entitas</th><th>Aksi</th><th>Perubahan (sebelum → sesudah)</th></tr></thead>
            <tbody>
              {rows.map((r) => {
                const ch = (r.changes ?? {}) as Record<string, unknown>;
                const entries = Object.entries(ch).filter(([k]) => !HIDE.has(k));
                return (
                  <tr key={r.id}>
                    <td className="whitespace-nowrap">{dateTime(r.created_at)}</td>
                    <td>{r.actor_name ?? "Sistem"}</td>
                    <td><span className="font-mono text-[12px]">{r.entity_type}</span><span className="block max-w-[180px] truncate font-mono text-[11px] text-muted">{r.entity_id}</span></td>
                    <td><Badge tone={r.action.includes("DELETE") || r.action.includes("FAILED") ? "red" : r.action === "INSERT" ? "green" : "blue"}>{r.action}</Badge></td>
                    <td className="max-w-[640px]">
                      {r.action === "UPDATE" ? (
                        <ul className="space-y-0.5">{entries.slice(0, 6).map(([k, v]) => {
                          const c = v as { old: unknown; new: unknown };
                          return <li key={k}><span className="font-mono text-[11.5px] text-muted">{k}</span>: <s className="text-muted">{fmt(c?.old)}</s> → <b>{fmt(c?.new)}</b></li>;
                        })}{entries.length > 6 && <li className="text-muted">+{entries.length - 6} kolom lain</li>}</ul>
                      ) : <span className="line-clamp-2 break-all font-mono text-[11.5px] text-ink-2">{JSON.stringify(ch, (k, v) => k === "tranche_id" ? undefined : v).slice(0, 300)}</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!rows.length && <Empty title="Tidak ada catatan audit untuk filter ini" />}
        </TableWrap>
        <Pager page={page} pageSize={PAGE} total={count ?? 0} hrefFor={(p) => qs({ page: String(p) })} />
      </Card>
    </>
  );
}

function fmt(v: unknown) {
  if (v === null || v === undefined || v === "") return "—";
  if (typeof v === "object") return JSON.stringify(v).slice(0, 60);
  return String(v).slice(0, 60);
}
