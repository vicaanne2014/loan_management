import Link from "next/link";
import { Suspense } from "react";
import { Bell, Bookmark, ChevronDown, History, LogOut, Repeat } from "lucide-react";
import { requireSession } from "@/lib/session";
import { menuFor } from "@/lib/rbac";
import { tasksFor } from "@/lib/data/tasks";
import { PamaFixLogo } from "@/components/brand";
import { Sidebar } from "@/components/layout/sidebar";
import { Flash } from "@/components/ui/client";
import { signOut, switchRole } from "../auth-actions";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const s = await requireSession();
  const tasks = await tasksFor(s.role);
  const pending = tasks.reduce((a, t) => a + t.count, 0);
  const initial = s.user.full_name.charAt(0).toUpperCase();

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-30 flex h-[88px] items-center justify-between border-b border-line bg-white px-5 sm:px-8 no-print">
        <Link href="/dashboard" className="flex items-center gap-4 lg:w-[300px] lg:justify-center" aria-label="Dashboard">
          <PamaFixLogo />
          <span className="hidden rounded-md border border-pama-yellow/60 bg-pama-yellow-50 px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-[#8a6a00] sm:block lg:hidden xl:block">
            Loan
          </span>
        </Link>
        <div className="flex items-center gap-2 sm:gap-5">
          <Link href="/admin/audit-log" className="hidden rounded-full p-2 text-ink hover:bg-canvas sm:block" title="Riwayat aktivitas">
            <History size={24} strokeWidth={1.6} />
          </Link>
          <Link href="/dashboard#tugas" className="relative rounded-full p-2 text-ink hover:bg-canvas" title="Tugas saya">
            <Bell size={24} strokeWidth={1.6} />
            {pending > 0 && (
              <span className="absolute right-0.5 top-0.5 grid min-w-[18px] place-items-center rounded-full bg-pama-red px-1 text-[10.5px] font-semibold text-white">
                {pending > 99 ? "99+" : pending}
              </span>
            )}
          </Link>
          <Link href="/reports" className="hidden rounded-full p-2 text-ink hover:bg-canvas sm:block" title="Laporan">
            <Bookmark size={24} strokeWidth={1.6} />
          </Link>
          <details className="group relative">
            <summary className="flex cursor-pointer list-none items-center gap-3 rounded-lg px-2 py-1 hover:bg-canvas">
              <span className="grid size-10 place-items-center rounded-full bg-pama-blue text-[16px] font-semibold text-white">{initial}</span>
              <span className="hidden text-left sm:block">
                <span className="block text-[15.5px] font-semibold text-ink">{s.user.full_name}</span>
                <span className="block text-[13px] text-muted">{s.roleLabel} - {s.user.group_name}</span>
              </span>
              <ChevronDown size={18} className="text-ink transition-transform group-open:rotate-180" />
            </summary>
            <div className="absolute right-0 top-full mt-2 w-64 overflow-hidden rounded-xl border border-line bg-white shadow-xl">
              <div className="border-b border-line px-4 py-3 text-[13px]">
                <div className="font-semibold text-ink">{s.user.email}</div>
                <div className="text-muted">NIK {s.user.nik} · {s.user.position}</div>
              </div>
              {s.roles.length > 1 && (
                <form action={switchRole}>
                  <button className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-[14px] hover:bg-canvas">
                    <Repeat size={16} /> Ganti role ({s.roles.length} role)
                  </button>
                </form>
              )}
              <form action={signOut}>
                <button className="flex w-full items-center gap-2 px-4 py-2.5 text-left text-[14px] text-pama-red hover:bg-canvas">
                  <LogOut size={16} /> Keluar
                </button>
              </form>
            </div>
          </details>
        </div>
      </header>

      <div className="flex">
        <aside className="sticky top-[88px] hidden h-[calc(100dvh-88px)] w-[300px] shrink-0 overflow-y-auto border-r border-line bg-white lg:block no-print">
          <Sidebar menu={menuFor(s.role)} />
        </aside>
        <main className="min-w-0 flex-1 px-4 py-7 sm:px-8 print-full">
          <Suspense>
            <Flash />
          </Suspense>
          {children}
        </main>
      </div>

      {/* navigasi ringkas untuk layar kecil */}
      <details className="fixed bottom-4 right-4 z-40 lg:hidden no-print">
        <summary className="grid size-14 cursor-pointer list-none place-items-center rounded-full bg-pama-blue text-[13px] font-semibold text-white shadow-xl">
          Menu
        </summary>
        <div className="absolute bottom-16 right-0 max-h-[70dvh] w-[290px] overflow-y-auto rounded-xl border border-line bg-white shadow-2xl">
          <Sidebar menu={menuFor(s.role)} />
        </div>
      </details>
    </div>
  );
}
