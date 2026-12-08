"use client";

import { useEffect, useRef, useState } from "react";
import { UserRound, X } from "lucide-react";
import { selectRole } from "../auth-actions";
import { btn, cx } from "@/components/ui";
import { SubmitButton } from "@/components/ui/client";
import { AppGlyph } from "@/components/brand";

type RoleOpt = { value: string; label: string; desc: string };

export function AppsGrid({ roles, autoOpen }: { roles: RoleOpt[]; autoOpen: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [picked, setPicked] = useState<string | null>(roles.length === 1 ? roles[0].value : null);
  useEffect(() => {
    if (autoOpen) ref.current?.showModal();
  }, [autoOpen]);

  const others = ["PTP", "MR", "OPEX", "TAXIS", "TAX MONITORING", "OTC"];
  const card = "flex h-[120px] items-center justify-between rounded-2xl px-6 text-left backdrop-blur-sm";
  return (
    <>
      <div className="grid w-full max-w-[1680px] gap-5 sm:grid-cols-2 lg:grid-cols-3">
        <button
          type="button"
          onClick={() => ref.current?.showModal()}
          className={cx(card, "bg-white/95 ring-4 ring-pama-yellow transition-transform hover:-translate-y-0.5 sm:col-span-2 lg:col-span-3")}
        >
          <div>
            <div className="text-[13px] font-semibold uppercase tracking-[0.18em] text-pama-yellow-700">Aplikasi baru · Funding</div>
            <div className="mt-1 text-[26px] font-semibold text-ink">LOAN MANAGEMENT</div>
            <div className="text-[14px] text-ink-2">Intercompany loan · Bank loan · Leasing · Kertas kerja bunga & WHT</div>
          </div>
          <span className="grid size-[70px] place-items-center rounded-full bg-pama-blue text-white shadow-lg">
            <AppGlyph />
          </span>
        </button>
        {others.map((o) => (
          <div key={o} className={cx(card, "cursor-not-allowed bg-white/70 opacity-80")} title="Aplikasi PamaFix lain — di luar cakupan LMS">
            <span className="text-[22px] text-ink">{o}</span>
            <span className="grid size-[70px] place-items-center rounded-full bg-white text-ink">
              <AppGlyph />
            </span>
          </div>
        ))}
      </div>

      <dialog ref={ref} className="m-auto w-[min(1000px,calc(100vw-32px))] rounded-2xl border-0 p-0 shadow-2xl backdrop:bg-black/45">
        <form action={selectRole} className="p-8">
          <div className="flex items-start justify-between">
            <div>
              <h2 className="text-[26px] font-semibold text-ink">Select Role</h2>
              <p className="mt-1 text-[15px] text-ink-2">Pilih role untuk sesi ini. Role dikelola di PamaFix; menu dan tombol menyesuaikan role yang dipilih.</p>
            </div>
            <button type="button" onClick={() => ref.current?.close()} className="rounded p-1 text-muted hover:bg-canvas" aria-label="Tutup">
              <X size={24} />
            </button>
          </div>
          {roles.length === 0 ? (
            <div className="mt-6 rounded-lg border border-pama-yellow-100 bg-pama-yellow-50 p-4 text-[14px] text-pama-yellow-700">
              Akun Anda belum memiliki role modul Funding. Minta admin PamaFix menambahkan role, lalu jalankan sinkronisasi user.
            </div>
          ) : (
            <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {roles.map((r) => (
                <label
                  key={r.value}
                  className={cx(
                    "flex cursor-pointer flex-col items-center gap-3 rounded-xl border bg-white px-4 py-5 text-center transition-colors",
                    picked === r.value ? "border-pama-blue ring-2 ring-pama-blue-100" : "border-line-strong hover:border-pama-blue/50",
                  )}
                >
                  <input type="radio" name="role" value={r.value} className="sr-only" checked={picked === r.value} onChange={() => setPicked(r.value)} />
                  <span className="grid size-[70px] place-items-center rounded-full bg-pama-blue-50 text-pama-blue">
                    <UserRound size={24} />
                  </span>
                  <span className="text-[17px] text-ink">{r.label}</span>
                  <span className="text-[12.5px] leading-snug text-muted">{r.desc}</span>
                </label>
              ))}
            </div>
          )}
          <div className="mt-8 flex justify-end gap-2">
            <button type="button" onClick={() => ref.current?.close()} className={btn("outline")}>Cancel</button>
            <SubmitButton disabled={!picked}>OK</SubmitButton>
          </div>
        </form>
      </dialog>
    </>
  );
}
