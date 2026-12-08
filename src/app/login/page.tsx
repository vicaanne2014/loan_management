import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { PamaFixLogo, PamaMark } from "@/components/brand";
import { getSession } from "@/lib/session";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Login" };

export default async function LoginPage() {
  const configured = !!process.env.NEXT_PUBLIC_SUPABASE_URL && !!process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (configured) {
    const s = await getSession().catch(() => null);
    if (s) redirect(s.role ? "/dashboard" : "/apps");
  }

  return (
    <main
      className="relative min-h-dvh overflow-hidden bg-pama-blue bg-cover bg-center p-4 sm:p-8 lg:p-10"
      style={{
        backgroundImage:
          "linear-gradient(rgba(0,29,102,.55), rgba(0,29,102,.65)), url(/brand/login-bg.jpg), radial-gradient(1200px 600px at 30% 60%, var(--pama-blue-700) 0%, var(--pama-blue) 100%)",
      }}
    >
      <div className="mx-auto grid min-h-[calc(100dvh-4rem)] max-w-[1380px] items-stretch gap-6 rounded-[28px] bg-canvas/85 p-4 shadow-2xl backdrop-blur-md sm:p-8 lg:grid-cols-[1.1fr_1fr]">
        <section className="relative hidden flex-col justify-between overflow-hidden rounded-[22px] bg-pama-blue/85 p-12 text-white lg:flex">
          <div>
            <PamaMark size={132} />
            <div className="mt-2 text-[44px] font-extrabold leading-none tracking-tight">PAMA</div>
            <div className="text-[15px] text-white/80">member of <span className="font-bold text-white">ASTRA</span></div>
            <h2 className="mt-14 text-[54px] font-extrabold leading-[1.15] tracking-tight">
              WE DO THE<br />MINING RIGHT
            </h2>
          </div>
          <div className="rounded-2xl bg-white/15 px-7 py-6 text-[21px] leading-snug backdrop-blur-sm">
            Loan Management — pencatatan intercompany loan, bank loan, dan leasing PAMA dalam satu kertas kerja.
          </div>
        </section>

        <section className="flex flex-col items-center justify-center gap-10 px-2 py-8 sm:px-8">
          <PamaFixLogo className="scale-125" />
          {configured ? (
            <LoginForm />
          ) : (
            <div className="max-w-[440px] rounded-xl border border-pama-yellow-100 bg-pama-yellow-50 p-5 text-[14px] leading-relaxed text-pama-yellow-700">
              <div className="mb-1 font-semibold">Supabase belum dikonfigurasi</div>
              Salin <code>.env.example</code> menjadi <code>.env.local</code>, isi URL dan kunci Supabase, jalankan migrasi &amp; seed
              (lihat README), lalu muat ulang halaman ini.
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
