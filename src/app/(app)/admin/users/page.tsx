import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Download, RefreshCw } from "lucide-react";
import { pageGuard } from "@/lib/session";
import { db } from "@/lib/supabase/server";
import { can, isRole, PERMISSIONS, PERMISSION_DESC, ROLE_LABEL, ROLES, type Role } from "@/lib/rbac";
import { dateTime } from "@/lib/format";
import { Badge, Card, CardBody, CardHead, cx, Empty, Notice, PageHeader, TableWrap , DownloadLink } from "@/components/ui";
import { FilterSelect, SearchBox, SubmitButton } from "@/components/ui/client";
import { syncUsers } from "../actions";

export const metadata: Metadata = { title: "User & Role" };

export default async function Users({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const s = await pageGuard("audit.read", ["TREASURY_ADMIN", "TREASURY_MANAGER", "AUDITOR", "SYSTEM_ADMIN"]);
  const sp = await searchParams;
  const [{ data: users }, { data: roleRows }, { data: ext }, { data: lastRun }] = await Promise.all([
    db().from("app_user").select("*").order("full_name"),
    db().from("app_user_role").select("user_id, role"),
    db().from("ext_pamafix_user").select("pamafix_user_id, full_name, email, funding_roles"),
    db().from("job_run").select("finished_at, message, status").eq("job_name", "SyncPamafixUserJob").order("started_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  const rolesOf = (id: string) => (roleRows ?? []).filter((r) => r.user_id === id).map((r) => r.role).filter(isRole) as Role[];
  const synced = new Set((users ?? []).map((u) => u.pamafix_user_id));
  const unsynced = (ext ?? []).filter((e) => !synced.has(e.pamafix_user_id));
  let rows = users ?? [];
  if (sp.q) rows = rows.filter((u) => `${u.full_name} ${u.nik} ${u.email}`.toLowerCase().includes(sp.q!.toLowerCase()));
  if (sp.role) rows = rows.filter((u) => rolesOf(u.id).includes(sp.role as Role));
  if (sp.status) rows = rows.filter((u) => (sp.status === "active") === u.is_active);
  if (sp.privileged) rows = rows.filter((u) => rolesOf(u.id).some((r) => can(r, "transaction.write") || can(r, "transaction.post") || can(r, "invoice.approve") || can(r, "config.write")));

  return (
    <>
      <PageHeader crumbs={[{ label: "Administrasi" }, { label: "User & Role" }]} title="User & Role"
        actions={
          <>
            <DownloadLink href="/api/export/users"><Download size={16} /> Download</DownloadLink>
            {s.role === "SYSTEM_ADMIN" && <form action={syncUsers}><SubmitButton pendingText="Menyinkronkan…"><RefreshCw size={15} /> Sync Sekarang</SubmitButton></form>}
          </>
        } />
      <div className="mb-5 grid gap-3 lg:grid-cols-2">
        <Notice tone="blue" title="User dan role dikelola di PamaFix (AM-20)">
          LMS tidak membuat user, tidak mengatur role, dan tidak menyimpan password. Halaman ini <b>baca-saja</b> — untuk menambah atau mengubah akses, hubungi admin PamaFix.
          {lastRun && <span className="mt-1 block text-[13px]">Sinkronisasi terakhir: {dateTime(lastRun.finished_at)} · {lastRun.message}</span>}
        </Notice>
        <Notice tone="yellow" title="Dependency go-live">
          Kelima role LMS beserta 13 permission-nya wajib didaftarkan lebih dulu di PamaFix. Role baru dikenali setelah user login ulang.
        </Notice>
      </div>
      {unsynced.length > 0 && (
        <div className="mb-5"><Notice tone="purple" title={`${unsynced.length} user di PamaFix belum tersinkron`}>
          {unsynced.map((u) => `${u.full_name} (${(u.funding_roles as string[]).map((r) => isRole(r) ? ROLE_LABEL[r] : r).join(", ")})`).join("; ")} —
          akun login dibuat oleh PamaFix SSO; setelah tersedia, jalankan Sync.
        </Notice></div>
      )}
      <Card className="mb-5 p-5">
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <Suspense><SearchBox placeholder="Cari nama, NIK, atau email" /></Suspense>
          <Suspense>
            <FilterSelect name="role" label="Role" options={ROLES.map((r) => ({ value: r, label: ROLE_LABEL[r] }))} />
            <FilterSelect name="status" label="Status" options={[{ value: "active", label: "Aktif" }, { value: "inactive", label: "Nonaktif" }]} />
          </Suspense>
          <Link href={`/admin/users?${new URLSearchParams({ ...(sp.privileged ? {} : { privileged: "1" }) })}`} className={cx("inline-flex h-8 items-center rounded-lg border px-3 text-[13.5px]", sp.privileged ? "border-pama-yellow bg-pama-yellow-50" : "border-line-strong text-ink-2")}>
            {sp.privileged ? "✓ " : ""}Hanya pemegang izin write/approve
          </Link>
        </div>
        <TableWrap className="border-0">
          <table className="tbl">
            <thead><tr><th>Nama</th><th>NIK · PamaFix ID</th><th>Email</th><th>Grup</th><th>Role modul Funding</th><th>Status</th><th>Sinkron terakhir</th><th>Login terakhir</th></tr></thead>
            <tbody>
              {rows.map((u) => (
                <tr key={u.id}>
                  <td className="font-medium">{u.full_name}<span className="block text-[12px] text-muted">{u.position}</span></td>
                  <td className="text-[13px]">{u.nik}<span className="block font-mono text-[11.5px] text-muted">{u.pamafix_user_id}</span></td>
                  <td className="text-[13px]">{u.email}</td>
                  <td>{u.group_name}</td>
                  <td className="space-x-1">{rolesOf(u.id).map((r) => <Badge key={r} tone={r === "TREASURY_MANAGER" ? "blue" : r === "PIC_INVOICE" ? "purple" : r === "SYSTEM_ADMIN" ? "orange" : r === "AUDITOR" ? "gray" : "green"}>{ROLE_LABEL[r]}</Badge>)}</td>
                  <td>{u.is_active ? <Badge tone="green">Aktif</Badge> : <Badge>Nonaktif</Badge>}</td>
                  <td className="text-[12.5px]">{dateTime(u.last_synced_at)}</td>
                  <td className="text-[12.5px]">{dateTime(u.last_login_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!rows.length && <Empty title="Tidak ada user yang cocok" />}
        </TableWrap>
      </Card>
      <Card>
        <CardHead title="Matriks Permission" sub="Yang sesungguhnya diperiksa backend — role hanyalah pengelompokan. write dan approve tidak pernah di role yang sama." />
        <CardBody>
          <TableWrap>
            <table className="tbl text-[13px]">
              <thead><tr><th>Permission</th><th>Untuk apa</th>{ROLES.map((r) => <th key={r} className="c">{ROLE_LABEL[r]}</th>)}</tr></thead>
              <tbody>
                {PERMISSIONS.map((p) => (
                  <tr key={p}><td className="font-mono text-[12px]">funding.{p}</td><td className="text-ink-2">{PERMISSION_DESC[p]}</td>
                    {ROLES.map((r) => <td key={r} className="c">{can(r, p) ? <span className="text-pama-green">✓</span> : <span className="text-muted">—</span>}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        </CardBody>
      </Card>
    </>
  );
}
