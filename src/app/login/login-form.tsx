"use client";

import { useActionState, useRef, useState } from "react";
import { Eye, EyeOff, Loader2 } from "lucide-react";
import { signIn } from "../auth-actions";
import { btn, cx } from "@/components/ui";

const DEMO = [
  { email: "rina.admin@pama-demo.id", name: "Rina Kartikasari", role: "Treasury Admin" },
  { email: "budi.admin@pama-demo.id", name: "Budi Santoso", role: "Treasury Admin" },
  { email: "hendra.manager@pama-demo.id", name: "Hendra Wijaya", role: "Treasury Manager" },
  { email: "dewi.lead@pama-demo.id", name: "Dewi Lestari", role: "Admin + Manager" },
  { email: "sari.invoice@pama-demo.id", name: "Sari Puspitasari", role: "PIC Invoice" },
  { email: "andi.auditor@pama-demo.id", name: "Andi Pratama", role: "Auditor" },
  { email: "admin.lms@pama-demo.id", name: "Admin Sistem LMS", role: "System Admin + Auditor" },
];
const DEMO_PASSWORD = "Pama@2026!";

const field =
  "h-11 w-full rounded-lg border border-line-strong bg-white px-4 text-[15px] text-ink placeholder:text-muted focus:border-pama-blue focus:outline-none focus:ring-2 focus:ring-pama-blue/30";

export function LoginForm() {
  const [state, action, pending] = useActionState(signIn, undefined);
  const [show, setShow] = useState(false);
  const email = useRef<HTMLInputElement>(null);
  const pass = useRef<HTMLInputElement>(null);

  return (
    <div className="w-full max-w-[420px]">
      <h1 className="text-[32px] font-semibold tracking-tight text-ink">Halo, selamat datang kembali!</h1>
      <p className="mt-2 text-[16px] text-ink">Masuk dengan akun PamaFix untuk membuka Loan Management.</p>

      <form action={action} className="mt-7 space-y-5">
        <div>
          <label htmlFor="email" className="mb-1.5 block text-[14.5px] font-medium text-ink">Email atau User ID</label>
          <input ref={email} id="email" name="email" type="email" autoComplete="username" required className={field} placeholder="nama@pama-demo.id" />
        </div>
        <div>
          <label htmlFor="password" className="mb-1.5 block text-[14.5px] font-medium text-ink">Password</label>
          <div className="relative">
            <input ref={pass} id="password" name="password" type={show ? "text" : "password"} autoComplete="current-password" required className={cx(field, "pr-11")} />
            <button type="button" onClick={() => setShow((v) => !v)} className="absolute right-3 top-1/2 -translate-y-1/2 text-muted" aria-label={show ? "Sembunyikan password" : "Tampilkan password"}>
              {show ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
          </div>
          <div className="mt-1.5 text-right text-[14px]">
            <span className="text-pama-blue" title="Reset password dilakukan di PamaFix — LMS tidak menyimpan password (AM-20)">Lupa password? Hubungi admin PamaFix</span>
          </div>
        </div>
        {state?.error && (
          <div role="alert" className="rounded-lg border border-[#f5c2c5] bg-pama-red-50 px-3 py-2 text-[13.5px] text-pama-red">{state.error}</div>
        )}
        <button type="submit" disabled={pending} className={cx(btn("primary"), "h-11 w-full text-[15px]")}>
          {pending && <Loader2 size={16} className="animate-spin" />} {pending ? "Memeriksa akun…" : "Login"}
        </button>
      </form>

      <div className="my-6 flex items-center gap-3 text-[14px] text-ink">
        <span className="h-px flex-1 bg-ink/40" /> Akun demo (seeder) <span className="h-px flex-1 bg-ink/40" />
      </div>
      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
        {DEMO.map((d) => (
          <button
            key={d.email}
            type="button"
            onClick={() => {
              if (email.current) email.current.value = d.email;
              if (pass.current) pass.current.value = DEMO_PASSWORD;
            }}
            className="rounded-lg border border-line bg-white px-3 py-2 text-left transition-colors hover:border-pama-yellow hover:bg-white"
          >
            <div className="text-[13px] font-semibold text-ink">{d.name}</div>
            <div className="text-[12px] text-muted">{d.role}</div>
          </button>
        ))}
      </div>
      <p className="mt-3 text-center text-[12.5px] text-ink">
        Klik salah satu untuk mengisi form · password semua akun: <span className="font-mono font-medium">{DEMO_PASSWORD}</span>
      </p>
    </div>
  );
}
