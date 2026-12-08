"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { CheckCircle2, Loader2, Search, X, XCircle } from "lucide-react";
import { btn, cx, inputCls, type Variant } from "./index";

export function SubmitButton({
  children, variant = "primary", size = "md", className, pendingText, disabled, name, value, pending: running,
}: {
  children: ReactNode; variant?: Variant; size?: "sm" | "md" | "lg"; className?: string; pendingText?: string;
  disabled?: boolean; name?: string; value?: string; pending?: boolean;
}) {
  const pending = useFormStatus().pending || !!running;
  return (
    <button type="submit" name={name} value={value} disabled={pending || disabled} className={cx(btn(variant, size), className)}>
      {pending && <Loader2 size={16} className="animate-spin" />}
      {pending ? pendingText ?? "Memproses…" : children}
    </button>
  );
}

/** Dialog konfirmasi berisi form (server action). `reason` = kolom alasan. */
export function ActionDialog({
  trigger, title, description, action, hidden, confirmLabel, variant = "primary", reason, reasonLabel,
  reasonRequired = true, triggerVariant, triggerSize = "md", children, triggerClassName,
}: {
  trigger: ReactNode; title: string; description?: ReactNode; action: (fd: FormData) => void | Promise<void>;
  hidden?: Record<string, string>; confirmLabel: string; variant?: Variant; reason?: boolean; reasonLabel?: string;
  reasonRequired?: boolean; triggerVariant?: Variant; triggerSize?: "sm" | "md"; children?: ReactNode;
  triggerClassName?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button type="button" onClick={() => ref.current?.showModal()} className={cx(btn(triggerVariant ?? variant, triggerSize), triggerClassName)}>
        {trigger}
      </button>
      <dialog ref={ref} className="m-auto w-[min(560px,calc(100vw-32px))] rounded-2xl border-0 p-0 shadow-2xl backdrop:bg-black/45">
        <form action={action} className="p-6 text-left">
          {hidden && Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
          <div className="mb-3 flex items-start justify-between gap-4">
            <h2 className="text-[16px] font-semibold leading-6 text-ink">{title}</h2>
            <button type="button" onClick={() => ref.current?.close()} aria-label="Tutup" className="rounded p-1 text-muted hover:bg-canvas">
              <X size={20} />
            </button>
          </div>
          {description && <div className="mb-4 text-[14px] leading-relaxed text-ink-2">{description}</div>}
          {children}
          {reason && (
            <div className="mb-2">
              <label className="mb-1.5 block text-[13.5px] font-medium text-ink-2">
                {reasonLabel ?? "Catatan"} {reasonRequired && <span className="text-pama-red">*</span>}
              </label>
              <textarea
                name="reason"
                required={reasonRequired}
                rows={3}
                className={cx(inputCls, "h-auto py-2")}
                placeholder="Tulis dengan jelas — tercatat permanen di log."
              />
            </div>
          )}
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" onClick={() => ref.current?.close()} className={btn("outline")}>Batal</button>
            <SubmitButton variant={variant}>{confirmLabel}</SubmitButton>
          </div>
        </form>
      </dialog>
    </>
  );
}

/** Pesan hasil tindakan dari ?ok= / ?err= */
export function Flash() {
  const sp = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const ok = sp.get("ok");
  const err = sp.get("err");
  const [closedFor, setClosedFor] = useState<string | null>(null);
  const key = `${ok}|${err}`;
  if ((!ok && !err) || closedFor === key) return null;
  const close = () => {
    setClosedFor(key);
    const p = new URLSearchParams(sp.toString());
    p.delete("ok");
    p.delete("err");
    router.replace(`${pathname}${p.size ? "?" + p.toString() : ""}`, { scroll: false });
  };
  return (
    <div
      role="status"
      className={cx(
        "mb-5 flex items-start gap-3 rounded-lg border px-4 py-3 text-[14px]",
        ok ? "border-pama-green-100 bg-pama-green-50 text-pama-green" : "border-pama-red-100 bg-pama-red-50 text-pama-red",
      )}
    >
      {ok ? <CheckCircle2 size={18} className="mt-0.5 shrink-0" /> : <XCircle size={18} className="mt-0.5 shrink-0" />}
      <div className="flex-1">{ok ?? err}</div>
      <button onClick={close} aria-label="Tutup pesan" className="opacity-70 hover:opacity-100">
        <X size={16} />
      </button>
    </div>
  );
}

/** Kotak pencarian: debounce 300 ms, tersimpan di URL (?q=) */
export function SearchBox({ placeholder = "Search" }: { placeholder?: string }) {
  const sp = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const [v, setV] = useState(sp.get("q") ?? "");
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const t = setTimeout(() => {
      const p = new URLSearchParams(window.location.search);
      if ((p.get("q") ?? "") === v) return;
      if (v) p.set("q", v);
      else p.delete("q");
      p.delete("page");
      router.replace(`${pathname}?${p.toString()}`, { scroll: false });
    }, 300);
    return () => clearTimeout(t);
  }, [v, router, pathname]);
  return (
    <div className="relative min-w-[220px] flex-1">
      <Search size={17} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" />
      <input value={v} onChange={(e) => setV(e.target.value)} placeholder={placeholder} className={cx(inputCls, "pl-9")} aria-label="Cari" />
    </div>
  );
}

/** Dropdown filter yang langsung memperbarui URL */
export function FilterSelect({
  name, label, options, allLabel = "Semua",
}: {
  name: string; label: string; options: { value: string; label: string }[]; allLabel?: string;
}) {
  const sp = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  return (
    <label className="flex items-center gap-2 text-[13.5px] text-ink-2">
      <span className="whitespace-nowrap">{label}</span>
      <select
        className={cx(inputCls, "w-auto min-w-[130px] pr-8")}
        value={sp.get(name) ?? ""}
        onChange={(e) => {
          const p = new URLSearchParams(sp.toString());
          if (e.target.value) p.set(name, e.target.value);
          else p.delete(name);
          p.delete("page");
          router.replace(`${pathname}?${p.toString()}`, { scroll: false });
        }}
      >
        <option value="">{allLabel}</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
    </label>
  );
}

/** Jam WIB di header halaman — "24 September 2026 | 08:58 WIB" */
export function WibClock({ fixedDate }: { fixedDate?: string }) {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    const tick = () => setNow(new Date());
    const first = setTimeout(tick, 0);
    const t = setInterval(tick, 30_000);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, []);
  if (!now) return <span className="text-[14px] font-medium text-ink">&nbsp;</span>;
  const bulan = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];
  const wib = new Date(now.getTime() + (now.getTimezoneOffset() + 420) * 60_000);
  const d = fixedDate ? new Date(fixedDate + "T00:00:00") : wib;
  const hh = String(wib.getHours()).padStart(2, "0");
  const mm = String(wib.getMinutes()).padStart(2, "0");
  return (
    <span className="num text-[14px] font-medium text-ink">
      {d.getDate()} {bulan[d.getMonth()]} {d.getFullYear()} | {hh}:{mm} WIB
    </span>
  );
}

export function PrintButton({ label = "Cetak / PDF" }: { label?: string }) {
  return (
    <button type="button" onClick={() => window.print()} className={btn("outline")}>
      {label}
    </button>
  );
}
