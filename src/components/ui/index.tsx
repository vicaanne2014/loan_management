import Link from "next/link";
import { clsx } from "clsx";
import { ArrowLeft, ChevronLeft, ChevronRight, Inbox } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";

export const cx = clsx;

// ---------------------------------------------------------------- tombol
export type Variant = "primary" | "warning" | "danger" | "outline" | "ghost" | "success";
export const btn = (variant: Variant = "primary", size: "sm" | "md" | "lg" = "md") =>
  cx(
    "inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-colors disabled:opacity-50 disabled:pointer-events-none whitespace-nowrap",
    size === "lg" ? "h-10 rounded-[8px] px-4 text-[16px]" : size === "md" ? "h-8 px-4 text-[14px]" : "h-8 px-3 text-[12px]",
    variant === "primary" && "bg-pama-blue text-white hover:bg-pama-blue-700 shadow-sm",
    variant === "warning" && "bg-pama-yellow text-ink hover:bg-pama-yellow-600 shadow-sm",
    variant === "danger" && "bg-pama-red text-white hover:brightness-95 shadow-sm",
    variant === "success" && "bg-pama-green text-white hover:brightness-95 shadow-sm",
    variant === "outline" && "border border-line-strong bg-white text-ink hover:bg-canvas",
    variant === "ghost" && "text-pama-blue hover:bg-pama-blue-50",
  );

export function Button({
  variant = "primary", size = "md", className, ...p
}: ComponentProps<"button"> & { variant?: Variant; size?: "sm" | "md" }) {
  return <button {...p} className={cx(btn(variant, size), className)} />;
}

export function LinkButton({
  variant = "primary", size = "md", className, ...p
}: ComponentProps<typeof Link> & { variant?: Variant; size?: "sm" | "md" }) {
  return <Link {...p} className={cx(btn(variant, size), className)} />;
}

/** Unduhan berkas dari route handler — sengaja <a> biasa (bukan navigasi halaman). */
export function DownloadLink({ href, children, className }: { href: string; children: ReactNode; className?: string }) {
  return (
    <a href={href} download className={cx("inline-flex h-8 items-center gap-2 rounded-lg border border-line-strong bg-white px-4 text-[14px] hover:bg-canvas", className)}>
      {children}
    </a>
  );
}

// ---------------------------------------------------------------- kartu
export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <section className={cx("rounded-[var(--radius-card)] border border-line bg-surface", className)}>{children}</section>;
}

export function CardHead({ title, sub, right }: { title: ReactNode; sub?: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 px-6 pt-5 pb-3">
      <div>
        <h2 className="text-[16px] font-semibold leading-6 text-ink">{title}</h2>
        {sub && <p className="mt-0.5 text-[13px] text-muted">{sub}</p>}
      </div>
      {right && <div className="flex items-center gap-2">{right}</div>}
    </div>
  );
}

export function CardBody({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cx("px-6 pb-6", className)}>{children}</div>;
}

// ---------------------------------------------------------------- header halaman
export function PageHeader({
  crumbs, title, back, actions, meta,
}: {
  crumbs?: { label: string; href?: string }[];
  title: ReactNode;
  back?: string;
  actions?: ReactNode;
  meta?: ReactNode;
}) {
  return (
    <div className="mb-6">
      {crumbs && crumbs.length > 0 && (
        <nav className="mb-2 flex flex-wrap items-center gap-1.5 text-[14px] text-muted" aria-label="Breadcrumb">
          {crumbs.map((c, i) => (
            <span key={i} className="flex items-center gap-1.5">
              {i > 0 && <span aria-hidden>/</span>}
              {c.href ? <Link href={c.href} className="hover:text-pama-blue">{c.label}</Link> : <span className="text-ink-2">{c.label}</span>}
            </span>
          ))}
        </nav>
      )}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-3">
          {back && (
            <Link href={back} className="rounded-md p-1 text-ink hover:bg-white" aria-label="Kembali">
              <ArrowLeft size={22} />
            </Link>
          )}
          <h1 className="truncate text-[20px] font-semibold leading-7 text-ink">{title}</h1>
          {meta}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2 no-print">{actions}</div>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- badge
export type Tone = "blue" | "green" | "yellow" | "red" | "gray" | "purple" | "orange" | "magenta";
const TONE: Record<Tone, string> = {
  blue: "bg-pama-blue-50 text-pama-blue border-pama-blue-100",
  green: "bg-pama-green-50 text-pama-green border-pama-green-100",
  yellow: "bg-pama-yellow-50 text-pama-yellow-700 border-pama-yellow-100",
  red: "bg-pama-red-50 text-pama-red border-pama-red-100",
  gray: "bg-head text-ink-2 border-line-strong",
  purple: "bg-pama-purple-50 text-pama-purple border-pama-purple-100",
  orange: "bg-pama-orange-50 text-pama-orange border-pama-orange-100",
  magenta: "bg-pama-magenta-50 text-pama-magenta border-pama-magenta-100",
};
export function Badge({ tone = "gray", children, className }: { tone?: Tone; children: ReactNode; className?: string }) {
  return (
    <span className={cx("inline-flex items-center gap-1 rounded-sm border px-2 py-px text-[12px] leading-5 whitespace-nowrap", TONE[tone], className)}>
      {children}
    </span>
  );
}

const STATUS: Record<string, [string, Tone]> = {
  DRAFT: ["Draft", "blue"],
  VERIFIED: ["Verified", "blue"],
  POSTED: ["Posted", "green"],
  REVERSED: ["Reversed", "red"],
  ACTIVE: ["Aktif", "green"],
  EXPIRED: ["Kadaluarsa", "red"],
  CLOSED: ["Ditutup", "gray"],
  CANCELLED: ["Dibatalkan", "magenta"],
  OPEN: ["Terbuka", "blue"],
  PENDING_APPROVAL: ["Menunggu Persetujuan", "yellow"],
  APPROVED: ["Disetujui", "blue"],
  SUBMITTED: ["Terkirim ke OTC", "purple"],
  REJECTED: ["Ditolak", "red"],
  FAILED: ["Gagal Kirim", "orange"],
  SENT: ["Terkirim", "green"],
  QUEUED: ["Antre", "yellow"],
  SUCCESS: ["Sukses", "green"],
  RUNNING: ["Berjalan", "blue"],
  PAID: ["Dibayar", "green"],
  PAID_OFF: ["Lunas", "green"],
  UNPAID: ["Belum dibayar", "gray"],
  OVERDUE: ["Terlambat", "red"],
  RELEASED: ["Dicairkan/Selesai", "green"],
};
export const statusLabel = (status: string) => STATUS[status]?.[0] ?? status;

export function StatusBadge({ status }: { status: string }) {
  const [label, tone] = STATUS[status] ?? [status, "gray" as Tone];
  return <Badge tone={tone}>{label}</Badge>;
}

// ---------------------------------------------------------------- statistik
export function StatCard({
  label, value, caption, icon, tone = "blue", href,
}: {
  label: string; value: ReactNode; caption?: ReactNode; icon: ReactNode; tone?: Tone; href?: string;
}) {
  const color: Record<Tone, string> = {
    blue: "text-pama-blue", yellow: "text-pama-yellow-700", purple: "text-pama-purple", green: "text-pama-green",
    red: "text-pama-red", gray: "text-ink", orange: "text-pama-orange", magenta: "text-pama-magenta",
  };
  const bg: Record<Tone, string> = {
    blue: "bg-pama-blue-50 text-pama-blue", yellow: "bg-pama-yellow-50 text-pama-yellow-700",
    purple: "bg-pama-purple-50 text-pama-purple", green: "bg-pama-green-50 text-pama-green",
    red: "bg-pama-red-50 text-pama-red", gray: "bg-canvas text-ink-2", orange: "bg-pama-orange-50 text-pama-orange",
    magenta: "bg-pama-magenta-50 text-pama-magenta",
  };
  const inner = (
    <div className="flex h-full flex-col rounded-xl border border-line bg-white p-4 transition-shadow hover:shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <span className="text-[14px] text-ink-2">{label}</span>
        <span className={cx("grid size-10 shrink-0 place-items-center rounded-lg", bg[tone])}>{icon}</span>
      </div>
      <div className={cx("num mt-2 text-[24px] font-semibold leading-8", color[tone])}>{value}</div>
      {caption && <div className="mt-1.5 text-[13px] text-muted">{caption}</div>}
    </div>
  );
  return href ? <Link href={href} className="block h-full">{inner}</Link> : inner;
}

// ---------------------------------------------------------------- key-value (detail PamaFix)
export function Field({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={className}>
      <div className="text-[13px] text-muted">{label} :</div>
      <div className="mt-1 text-[14.5px] text-ink">{children ?? "—"}</div>
    </div>
  );
}
export function FieldGrid({ children, cols = 2 }: { children: ReactNode; cols?: 2 | 3 | 4 }) {
  return (
    <div className={cx("grid gap-x-10 gap-y-5", cols === 2 && "sm:grid-cols-2", cols === 3 && "sm:grid-cols-3", cols === 4 && "sm:grid-cols-2 lg:grid-cols-4")}>
      {children}
    </div>
  );
}

// ---------------------------------------------------------------- tabel & kosong
export function TableWrap({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cx("overflow-x-auto rounded-xl border border-line bg-white", className)}>{children}</div>;
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 py-12 text-center">
      <Inbox className="text-line-strong" size={40} strokeWidth={1.3} />
      <div className="text-[15px] font-medium text-ink-2">{title}</div>
      {children && <div className="max-w-md text-[13px] text-muted">{children}</div>}
    </div>
  );
}

export function Notice({ tone = "blue", title, children }: { tone?: Tone; title?: ReactNode; children?: ReactNode }) {
  const map: Record<Tone, string> = {
    blue: "border-pama-blue-100 bg-pama-blue-50 text-pama-blue-700",
    yellow: "border-pama-yellow-100 bg-pama-yellow-50 text-pama-yellow-700",
    red: "border-pama-red-100 bg-pama-red-50 text-pama-red",
    green: "border-pama-green-100 bg-pama-green-50 text-pama-green",
    gray: "border-line bg-canvas text-ink-2",
    purple: "border-pama-purple-100 bg-pama-purple-50 text-pama-purple",
    orange: "border-pama-orange-100 bg-pama-orange-50 text-pama-orange",
    magenta: "border-pama-magenta-100 bg-pama-magenta-50 text-pama-magenta",
  };
  return (
    <div className={cx("rounded-lg border px-4 py-3 text-[13.5px] leading-relaxed", map[tone])}>
      {title && <div className="mb-0.5 font-semibold">{title}</div>}
      {children}
    </div>
  );
}

// ---------------------------------------------------------------- tab & paging (link-based)
export function Tabs({ tabs, active }: { tabs: { key: string; label: ReactNode; href: string }[]; active: string }) {
  return (
    <div className="mb-4 flex flex-wrap gap-1 rounded-t-lg">
      {tabs.map((t) => (
        <Link
          key={t.key}
          href={t.href}
          scroll={false}
          className={cx(
            "rounded-t-lg px-4 py-2 text-[14px] transition-colors",
            t.key === active ? "bg-white font-medium text-pama-blue shadow-[0_-1px_0_var(--line)]" : "bg-head text-ink-2 hover:bg-white",
          )}
        >
          {t.label}
        </Link>
      ))}
    </div>
  );
}

export function Pager({ page, pageSize, total, hrefFor }: { page: number; pageSize: number; total: number; hrefFor: (p: number) => string }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-3 text-[13px] text-muted">
      <span>Menampilkan {from}–{to} dari {total.toLocaleString("id-ID")}</span>
      <div className="flex items-center gap-1">
        <Link aria-label="Sebelumnya" href={hrefFor(Math.max(1, page - 1))} className={cx("rounded-md p-1.5 hover:bg-canvas", page <= 1 && "pointer-events-none opacity-40")}>
          <ChevronLeft size={16} />
        </Link>
        <span className="px-2 text-ink">{page} / {pages}</span>
        <Link aria-label="Berikutnya" href={hrefFor(Math.min(pages, page + 1))} className={cx("rounded-md p-1.5 hover:bg-canvas", page >= pages && "pointer-events-none opacity-40")}>
          <ChevronRight size={16} />
        </Link>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- form
export const inputCls =
  "h-8 w-full rounded-lg border border-line-strong bg-white px-3 text-[14px] text-ink placeholder:text-placeholder focus:border-pama-blue focus:outline-none focus:ring-2 focus:ring-pama-blue-100 disabled:bg-canvas [&[readonly]]:bg-calc";

export function Label({ children, htmlFor, required, hint }: { children: ReactNode; htmlFor?: string; required?: boolean; hint?: ReactNode }) {
  return (
    <label htmlFor={htmlFor} className="mb-1.5 block text-[13.5px] font-medium text-ink-2">
      {children} {required && <span className="text-pama-red">*</span>}
      {hint && <span className="ml-1 font-normal text-muted">{hint}</span>}
    </label>
  );
}

export function SectionTitle({ children, sub }: { children: ReactNode; sub?: ReactNode }) {
  return (
    <div className="mb-4 mt-2 border-b border-line pb-2">
      <h3 className="text-[13px] font-semibold uppercase tracking-wider text-pama-blue">{children}</h3>
      {sub && <p className="mt-0.5 text-[12.5px] text-muted">{sub}</p>}
    </div>
  );
}

/** Penanda keyakinan dari dokumen spesifikasi */
export function Confidence({ kind }: { kind: "ok" | "asumsi" | "menunggu" }) {
  if (kind === "ok") return <Badge tone="green">Terkonfirmasi</Badge>;
  if (kind === "asumsi") return <Badge tone="yellow">Asumsi</Badge>;
  return <Badge tone="yellow">Menunggu konfirmasi</Badge>;
}
