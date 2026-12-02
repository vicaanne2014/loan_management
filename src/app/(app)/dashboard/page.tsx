import type { Metadata } from "next";
import Link from "next/link";
import {
  AlertTriangle, Banknote, CalendarClock, CheckCircle2, ClipboardList, Gauge, Hourglass, Landmark, PieChart, Scale, Truck, Wallet,
} from "lucide-react";
import { requireSession } from "@/lib/session";
import type { Role } from "@/lib/rbac";
import { ROLE_LABEL } from "@/lib/rbac";
import { dashboardData, systemHealth } from "@/lib/data/dashboard";
import { tasksFor } from "@/lib/data/tasks";
import { compact, date, dateTime, money } from "@/lib/format";
import { Badge, Card, CardBody, CardHead, cx, Notice, PageHeader, StatCard } from "@/components/ui";
import { WibClock } from "@/components/ui/client";
import { OutstandingByParty } from "@/components/charts";

export const metadata: Metadata = { title: "Dashboard" };

type W = "W1" | "W2" | "W3" | "W4" | "W5" | "W6" | "W7" | "W8" | "W9" | "S1" | "S2";
// Widget × Role — spesifikasi §1.3
const SEES: Record<Role, W[]> = {
  TREASURY_ADMIN: ["W1", "W2", "W3", "W4", "W5", "W6", "W7", "W8", "S1"],
  TREASURY_MANAGER: ["W1", "W2", "W3", "W4", "W5", "W6", "W7", "W8", "W9", "S1"],
  PIC_INVOICE: ["W1", "W4", "W5", "W8", "S1"],
  AUDITOR: ["W1", "W2", "W3", "W4", "W5", "W6", "W7", "W8", "W9", "S2"],
  SYSTEM_ADMIN: ["W1", "S1", "S2"],
};

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ ccy?: string; denied?: string }> }) {
  const s = await requireSession();
  const sp = await searchParams;
  const ccy = sp.ccy === "IDR" ? "IDR" : "USD";
  const sees = new Set(SEES[s.role]);
  const [d, tasks, health] = await Promise.all([
    dashboardData(ccy),
    sees.has("S1") ? tasksFor(s.role) : Promise.resolve([]),
    sees.has("S2") ? systemHealth() : Promise.resolve(null),
  ]);

  return (
    <>
      <PageHeader crumbs={[{ label: "Dashboard" }]} title="Dashboard" actions={<WibClock fixedDate={process.env.LMS_TODAY || undefined} />} />

      {sp.denied && (
        <div className="mb-5">
          <Notice tone="yellow" title="Halaman tidak tersedia untuk role Anda">
            Role {s.roleLabel} tidak memiliki izin <code>{sp.denied}</code>. Ganti role lewat menu profil bila akun Anda memiliki role lain.
          </Notice>
        </div>
      )}

      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <p className="text-[14px] text-ink-2">
          Posisi per <span className="font-semibold text-ink">{date(d.today)}</span> · tampilan untuk <Badge tone="blue">{ROLE_LABEL[s.role]}</Badge>
        </p>
        <div className="inline-flex rounded-lg border border-line bg-white p-1 text-[13.5px]" role="tablist" aria-label="Mata uang">
          {["USD", "IDR"].map((c) => (
            <Link key={c} href={`/dashboard?ccy=${c}`} role="tab" aria-selected={c === ccy}
              className={cx("rounded-md px-4 py-1.5", c === ccy ? "bg-pama-blue font-medium text-white" : "text-ink-2 hover:bg-canvas")}>
              {c}
            </Link>
          ))}
        </div>
      </div>

      {/* W1 Total Fasilitas + W2 Utilisasi */}
      <Card className="mb-5 p-6">
        <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard label="Total Plafon" value={compact(d.plafond)} caption={`${d.activeCount} fasilitas aktif · ${ccy} ${money(d.plafond, 0)}`} icon={<Landmark size={20} />} tone="yellow" href="/intercompany/summarize" />
          <StatCard label="Outstanding" value={compact(d.outstanding)} caption={`Pokok belum dilunasi · ${ccy} ${money(d.outstanding, 0)}`} icon={<Wallet size={20} />} tone="blue" href="/intercompany/summarize" />
          <StatCard label="Undrawn" value={compact(d.undrawn)} caption={`Sisa jatah dapat ditarik · ${ccy} ${money(d.undrawn, 0)}`} icon={<Hourglass size={20} />} tone="purple" href="/intercompany/summarize" />
          {sees.has("W2") ? (
            <StatCard label="Utilisasi" value={`${d.utilization.replace(".", ",")}%`} caption="Outstanding ÷ plafon" icon={<Gauge size={20} />} tone="green" />
          ) : (
            <StatCard label="Fasilitas" value={d.facilityCount} caption="Jumlah fasilitas intercompany" icon={<CheckCircle2 size={20} />} tone="green" />
          )}
        </div>
      </Card>

      {sees.has("S1") && tasks.length > 0 && (
        <Card className="mb-5">
          <div id="tugas" />
          <CardHead title="Tugas Saya" sub={`Pekerjaan yang menunggu Anda sebagai ${s.roleLabel}`} right={<ClipboardList className="text-pama-blue" size={22} />} />
          <CardBody>
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
              {tasks.map((t) => (
                <Link key={t.label} href={t.href} className={cx(
                  "flex items-center justify-between gap-3 rounded-xl border px-4 py-3.5 transition-colors hover:bg-canvas",
                  t.count > 0 ? "border-line-strong" : "border-line opacity-70",
                )}>
                  <span className="text-[14px] text-ink-2">{t.label}</span>
                  <span className={cx("num text-[24px] font-semibold",
                    t.count === 0 ? "text-muted" : t.tone === "red" ? "text-pama-red" : t.tone === "yellow" ? "text-pama-yellow-600" : t.tone === "purple" ? "text-pama-purple" : "text-pama-blue")}>
                    {t.count}
                  </span>
                </Link>
              ))}
            </div>
          </CardBody>
        </Card>
      )}

      <div className="grid gap-5 xl:grid-cols-5">
        {sees.has("W3") && (
          <Card className="xl:col-span-3">
            <CardHead title="Outstanding per Perusahaan" sub="Klik batang untuk membuka kertas kerja" right={<PieChart className="text-pama-blue" size={22} />} />
            <CardBody><OutstandingByParty data={d.byParty} ccy={ccy} /></CardBody>
          </Card>
        )}

        {sees.has("W8") && (
          <Card className={cx(sees.has("W3") ? "xl:col-span-2" : "xl:col-span-5", d.overdue.length > 0 && "border-[#f5c2c5]")}>
            <CardHead
              title={<span className="flex items-center gap-2">{d.overdue.length > 0 && <AlertTriangle size={18} className="text-pama-red" />} Overdue</span>}
              sub="Periode bunga berakhir tanpa pelunasan / rollover"
              right={<Badge tone={d.overdue.length ? "red" : "green"}>{d.overdue.length ? `${d.overdue.length} tranche` : "Nihil"}</Badge>}
            />
            <CardBody>
              {d.overdue.length === 0 ? (
                <div className="rounded-lg bg-pama-green-50 px-4 py-6 text-center text-[14px] text-[#1f6e37]">Tidak ada keterlambatan.</div>
              ) : (
                <ul className="divide-y divide-line">
                  {d.overdue.map((o) => (
                    <li key={o.agreement + o.trancheNo}>
                      <Link href={`/intercompany/facilities/${o.facilityId}?tab=kertas-kerja`} className="flex items-center justify-between gap-3 py-3 hover:text-pama-blue">
                        <span>
                          <span className="font-semibold">{o.party}</span> <span className="text-muted">· {o.agreement} · tranche #{o.trancheNo}</span>
                          <span className="block text-[12.5px] text-pama-red">Jatuh tempo {date(o.dueDate)} · +{-o.days} hari</span>
                        </span>
                        <span className="num text-[14px] font-semibold">{money(o.outstanding)}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </CardBody>
          </Card>
        )}
      </div>

      <div className="mt-5 grid gap-5 lg:grid-cols-2 xl:grid-cols-3">
        {sees.has("W4") && (
          <Card>
            <CardHead title="Jatuh Tempo Mendatang" sub="Akhir periode bunga tranche terbuka" right={<CalendarClock className="text-pama-blue" size={22} />} />
            <CardBody>
              <div className="mb-4 grid grid-cols-3 gap-2 text-center">
                {([["30 hari", d.due30], ["60 hari", d.due60], ["90 hari", d.due90]] as const).map(([l, b]) => (
                  <div key={l} className="rounded-lg bg-canvas px-2 py-3">
                    <div className="text-[12px] text-muted">{l}</div>
                    <div className="num text-[20px] font-semibold text-ink">{b.count}</div>
                    <div className="num text-[12px] text-ink-2">{compact(b.amount)}</div>
                  </div>
                ))}
              </div>
              <ul className="space-y-2 text-[13.5px]">
                {d.upcoming.map((u) => (
                  <li key={u.agreement + u.trancheNo} className="flex justify-between gap-2">
                    <span><span className="font-medium">{u.party}</span> <span className="text-muted">#{u.trancheNo} · {date(u.dueDate)}</span></span>
                    <span className="num">{compact(u.outstanding)}</span>
                  </li>
                ))}
              </ul>
              <Link href="/monitoring/due-dates" className="mt-4 inline-block text-[13.5px] font-medium text-pama-blue">Lihat semua jatuh tempo →</Link>
            </CardBody>
          </Card>
        )}

        {sees.has("W5") && (
          <Card>
            <CardHead title="Interest Receivable" sub="Bunga periode berjalan (baris periode terposting)" right={<Banknote className="text-pama-green" size={22} />} />
            <CardBody>
              <div className="num text-[28px] font-semibold text-pama-green">{ccy} {money(d.accrued)}</div>
              <div className="mt-1 text-[13px] text-muted">Bruto, sebelum WHT 15%</div>
              <div className="mt-5 rounded-lg border border-line px-4 py-3">
                <div className="text-[13px] text-ink-2">Belum dibuatkan tagihan</div>
                <div className="num text-[18px] font-semibold text-ink">{ccy} {money(d.notInvoiced)}</div>
              </div>
              <Link href="/monitoring/invoice-queue" className="mt-4 inline-block text-[13.5px] font-medium text-pama-blue">Antrean tagihan bunga →</Link>
            </CardBody>
          </Card>
        )}

        {(sees.has("W6") || sees.has("W7")) && (
          <Card>
            <CardHead title="Bank Loan & Leasing" sub="PAMA sebagai peminjam" right={<Truck className="text-pama-purple" size={22} />} />
            <CardBody className="space-y-4">
              {sees.has("W6") && (
                <Link href="/bank-loans/cash" className="block rounded-lg border border-line px-4 py-3 hover:bg-canvas">
                  <div className="flex justify-between text-[13px] text-ink-2"><span>Posisi Bank Loan Tunai · {d.bank.count} fasilitas</span>{d.bank.waitingRate > 0 && <Badge tone="yellow">{d.bank.waitingRate} menunggu rate</Badge>}</div>
                  <div className="num mt-1 text-[20px] font-semibold">{ccy} {compact(d.bank.outstanding)}</div>
                  <div className="mt-1 text-[12.5px] text-muted">Undrawn {compact(d.bank.undrawn)}</div>
                  {d.bank.next && <div className="mt-1 text-[12.5px] text-muted">Jatuh tempo terdekat {date(d.bank.next.date)} · {d.bank.next.name} · {d.bank.next.amount === null ? "menunggu rate" : compact(d.bank.next.amount)}</div>}
                </Link>
              )}
              {sees.has("W7") && (
                <Link href="/leasing" className="block rounded-lg border border-line px-4 py-3 hover:bg-canvas">
                  <div className="flex justify-between text-[13px] text-ink-2"><span>Posisi Leasing · {d.leasing.count} kontrak</span><Badge tone="yellow">Asumsi</Badge></div>
                  <div className="num mt-1 text-[20px] font-semibold">{ccy} {compact(d.leasing.outstanding)}</div>
                  {d.leasing.next && <div className="mt-1 text-[12.5px] text-muted">Cicilan terdekat {date(d.leasing.next.date)} · {d.leasing.next.name} · {compact(d.leasing.next.amount)}</div>}
                </Link>
              )}
            </CardBody>
          </Card>
        )}

        {sees.has("W9") && (
          <Card>
            <CardHead title="Net Funding Position" sub="Piutang intercompany − utang bank & leasing" right={<Scale className="text-pama-blue" size={22} />} />
            <CardBody>
              <div className={cx("num text-[28px] font-semibold", d.net.startsWith("-") ? "text-pama-red" : "text-pama-blue")}>{ccy} {compact(d.net)}</div>
              <dl className="mt-4 space-y-1.5 text-[13.5px]">
                <div className="flex justify-between"><dt className="text-ink-2">Piutang intercompany</dt><dd className="num">{money(d.outstanding, 0)}</dd></div>
                <div className="flex justify-between"><dt className="text-ink-2">Utang bank</dt><dd className="num">−{money(d.bank.outstanding, 0)}</dd></div>
                <div className="flex justify-between"><dt className="text-ink-2">Utang leasing</dt><dd className="num">−{money(d.leasing.outstanding, 0)}</dd></div>
              </dl>
              <p className="mt-3 text-[12px] text-muted">Mata uang tidak pernah dijumlahkan lintas {ccy}/{ccy === "USD" ? "IDR" : "USD"}.</p>
            </CardBody>
          </Card>
        )}

        {health && (
          <Card>
            <CardHead title="Kesehatan Sistem" sub="Status koneksi integrasi terakhir" />
            <CardBody>
              <ul className="space-y-2 text-[13.5px]">
                {health.systems.map((x) => (
                  <li key={x.system} className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2">
                      <span className={cx("size-2.5 rounded-full", x.success ? "bg-pama-green" : "bg-pama-red")} />
                      {x.system}
                    </span>
                    <span className="text-[12px] text-muted">{dateTime(x.created_at)}</span>
                  </li>
                ))}
              </ul>
              {health.failedJobs.length > 0 && (
                <div className="mt-4 rounded-lg bg-pama-red-50 px-3 py-2 text-[12.5px] text-pama-red">
                  {health.failedJobs.length} job gagal — terakhir {health.failedJobs[0].job_name}: {health.failedJobs[0].message}
                </div>
              )}
              <Link href="/admin/integrations" className="mt-4 inline-block text-[13.5px] font-medium text-pama-blue">Monitoring integrasi →</Link>
            </CardBody>
          </Card>
        )}
      </div>
    </>
  );
}
