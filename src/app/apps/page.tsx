import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { LogOut } from "lucide-react";
import { getSession } from "@/lib/session";
import { ROLE_DESC, ROLE_LABEL } from "@/lib/rbac";
import { PamaFixLogo } from "@/components/brand";
import { signOut } from "../auth-actions";
import { AppsGrid } from "./role-picker";

export const metadata: Metadata = { title: "PAMA Featured Apps" };

export default async function AppsPage({ searchParams }: { searchParams: Promise<{ select?: string; err?: string }> }) {
  const s = await getSession();
  if (!s) redirect("/login");
  const sp = await searchParams;
  const roles = s.roles.map((r) => ({ value: r, label: ROLE_LABEL[r], desc: ROLE_DESC[r] }));

  return (
    <main
      className="min-h-dvh bg-pama-blue bg-cover bg-center"
      style={{
        backgroundImage:
          "linear-gradient(rgba(0,29,102,.62), rgba(0,29,102,.72)), url(/brand/login-bg.jpg), radial-gradient(1200px 600px at 30% 60%, var(--pama-blue-700) 0%, var(--pama-blue) 100%)",
      }}
    >
      <header className="flex items-center justify-between px-6 py-4 sm:px-10">
        <div className="rounded-xl bg-white/95 px-4 py-2"><PamaFixLogo /></div>
        <div className="flex items-center gap-4 text-white">
          <div className="text-right">
            <div className="text-[15px] font-semibold">{s.user.full_name}</div>
            <div className="text-[12.5px] text-white/75">{s.user.position} · {s.user.group_name}</div>
          </div>
          <form action={signOut}>
            <button className="inline-flex items-center gap-2 h-8 rounded-lg border border-white/40 px-3 text-[14px] hover:bg-white/10">
              <LogOut size={16} /> Keluar
            </button>
          </form>
        </div>
      </header>
      <section className="flex flex-col items-center px-6 pb-16 pt-10 text-white sm:px-10">
        <h1 className="text-[36px] font-semibold tracking-tight">PAMA Featured Apps</h1>
        <p className="mt-3 max-w-[900px] text-center text-[17px] tracking-wide text-white/90">
          Daftar aplikasi yang tersedia untuk akun Anda. Pilih Loan Management, lalu pilih role yang akan dipakai.
        </p>
        {sp.err && <div className="mt-6 rounded-lg bg-pama-red-50 px-4 py-2 text-[14px] text-pama-red">{sp.err}</div>}
        <div className="mt-10 flex w-full justify-center">
          <AppsGrid roles={roles} autoOpen={sp.select === "1"} />
        </div>
      </section>
    </main>
  );
}
