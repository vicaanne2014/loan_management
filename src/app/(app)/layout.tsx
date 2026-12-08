import Link from "next/link";
import { Suspense } from "react";
import { ChevronDown, History, LogOut, Repeat } from "lucide-react";
import { requireSession } from "@/lib/session";
import { menuFor } from "@/lib/rbac";
import { PamaFixLogo } from "@/components/brand";
import { Sidebar } from "@/components/layout/sidebar";
import { Flash } from "@/components/ui/client";
import { signOut, switchRole } from "../auth-actions";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const s = await requireSession();
  const initial = s.user.full_name.charAt(0).toUpperCase();
  const menu = menuFor(s.role);

  return (
    <div className="min-h-dvh">
      <header className="sticky top-0 z-30 flex h-16 items-center justify-between border-b border-line bg-white px-4 sm:pl-0 sm:pr-6 no-print">
        <Link href="/dashboard" className="flex items-center gap-3 sm:pl-4 lg:w-[250px] lg:justify-center lg:pl-0" aria-label="Dashboard">
          <PamaFixLogo />
          <span className="hidden rounded-sm border border-pama-yellow-100 bg-pama-yellow-50 px-2 py-px text-[12px] font-semibold uppercase leading-5 tracking-wider text-pama-yellow-700 sm:block lg:hidden xl:block">
            Loan
          </span>
        </Link>
        <div className="flex items-center gap-2 sm:gap-5">
          <Link href="/admin/audit-log" className="hidden rounded-full p-2 text-ink hover:bg-canvas sm:block" title="Riwayat aktivitas">
            <History size={20} strokeWidth={1.6} />
          </Link>
          <details className="group relative">
            <summary className="flex cursor-pointer list-none items-center gap-3 rounded-lg px-2 py-1 hover:bg-canvas">
              <span className="grid size-8 place-items-center rounded-full bg-pama-blue text-[14px] font-semibold text-white">{initial}</span>
              <span className="hidden text-left sm:block">
                <span className="block text-[14px] font-semibold leading-[22px] text-ink">{s.user.full_name}</span>
                <span className="block text-[12px] leading-5 text-muted">{s.roleLabel} - {s.user.group_name}</span>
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
        <aside className="nav-dark sticky top-16 hidden h-[calc(100dvh-64px)] w-[250px] shrink-0 overflow-y-auto bg-pama-blue lg:block no-print">
          <Sidebar menu={menu} />
        </aside>
        <main className="min-w-0 flex-1 px-4 pb-8 pt-6 sm:px-6 print-full">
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
        <div className="nav-dark absolute bottom-16 right-0 max-h-[70dvh] w-[250px] overflow-y-auto rounded-xl bg-pama-blue shadow-2xl">
          <Sidebar menu={menu} />
        </div>
      </details>
    </div>
  );
}
