import Link from "next/link";
import { compact, date } from "@/lib/format";
import { payload } from "@/lib/integration";
import type { Reminder } from "@/lib/data/dashboard";

/** Tanda seru pengingat: klik untuk melihat, dengan pilihan kirim email. */
export function ReminderAlert({ items }: { items: Reminder[] }) {
  if (!items.length) return null;
  return (
    <details className="mb-5 rounded-lg border border-pama-red-100 bg-pama-red-50 px-4 py-3">
      <summary className="flex cursor-pointer items-center gap-3 text-[14px] font-semibold text-pama-red">
        <span aria-hidden className="grid size-6 place-items-center rounded-full bg-pama-red font-bold text-white">!</span>
        {items.length} kewajiban jatuh tempo dalam 14 hari atau sudah lewat
      </summary>
      <ul className="mt-3 space-y-2 text-[13.5px]">
        {items.map((i) => {
          const subject = `Pengingat jatuh tempo ${i.ref} - ${date(i.dueDate)}`;
          const value = i.amount === null ? "menunggu rate" : `${i.currency} ${i.amount}`;
          const body = `${i.party}, ${i.ref}: ${value}, jatuh tempo ${date(i.dueDate)}.`;
          const json = JSON.stringify(payload("email", { subject, body }), null, 2);
          return (
            <li key={i.key} className="flex flex-wrap items-center justify-between gap-2">
              <Link href={i.href} className="hover:underline">
                <span className="text-muted">{MODULE[i.module]}</span> · <b>{i.party}</b> · {i.ref} · {date(i.dueDate)} · {i.amount === null ? "menunggu rate" : `${i.currency} ${compact(i.amount)}`} {i.days < 0 ? `(lewat ${-i.days} hari)` : `(${i.days} hari lagi)`}
              </Link>
              <span className="flex gap-3">
                <a href={`mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`} className="font-medium text-pama-blue hover:underline">Kirim email</a>
                <a href={`data:application/json;charset=utf-8,${encodeURIComponent(json)}`} download="email-pengingat.json" className="text-pama-blue hover:underline">JSON</a>
              </span>
            </li>
          );
        })}
      </ul>
    </details>
  );
}

const MODULE = { interco: "Intercompany", bank: "Bank Loan", leasing: "Leasing" };

type Module = { label: string; href: string; value?: string; caption?: string };

export function ModuleSummary({ modules }: { modules: Module[] }) {
  if (!modules.length) return null;
  return (
    <nav aria-label="Ringkasan per modul" className="mb-5 grid gap-3 sm:grid-cols-3 xl:grid-cols-5">
      {modules.map((m) => (
        <Link key={m.href} href={m.href} className="rounded-lg border border-line bg-white px-4 py-3 hover:bg-canvas">
          <div className="text-[13px] text-ink-2">{m.label}</div>
          <div className="num text-[18px] font-semibold">{m.value}</div>
          <div className="text-[12px] text-muted">{m.caption} · lihat rincian →</div>
        </Link>
      ))}
    </nav>
  );
}
