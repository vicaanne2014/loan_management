/**
 * Identitas visual — DIBUAT ULANG dari screenshot PamaFix sebagai pengganti sementara.
 * Ganti dengan aset resmi PAMA bila tersedia (letakkan di public/brand/ lalu ubah komponen ini).
 */
export function PamaFixLogo({ className = "", sub = true }: { className?: string; sub?: boolean }) {
  return (
    <div className={`inline-flex select-none flex-col items-center leading-none ${className}`} aria-label="PamaFix">
      <div className="flex items-center italic" style={{ fontWeight: 800, letterSpacing: "-0.02em" }}>
        <span
          className="text-[30px]"
          style={{
            background: "linear-gradient(180deg,#ffd21f 0%,#f2a900 100%)",
            WebkitBackgroundClip: "text",
            color: "transparent",
          }}
        >
          PAMA
        </span>
        <span
          className="relative ml-0.5 px-2 text-[30px] text-white"
          style={{
            background: "linear-gradient(180deg,#1f6fd1 0%,#0b3d91 100%)",
            clipPath: "polygon(10% 0,100% 0,90% 100%,0 100%)",
          }}
        >
          FIX
        </span>
      </div>
      {sub && (
        <div className="mt-1 text-[10.5px] font-medium tracking-wide text-pama-blue">
          finance <span className="mx-0.5">•</span> integrated <span className="mx-0.5">•</span> experience
        </div>
      )}
    </div>
  );
}

export function PamaMark({ size = 120 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 120 120" role="img" aria-label="PAMA">
      <rect x="4" y="4" width="112" height="112" rx="14" fill="#f5c000" stroke="#fff" strokeWidth="4" />
      <path d="M20 96 L58 22 L58 96 Z" fill="#23408e" />
      <path d="M66 22 L100 96 L78 96 L66 70 Z" fill="#23408e" />
      <path d="M58 22 L66 22 L66 96 L58 96 Z" fill="#f5c000" />
    </svg>
  );
}

export function AppGlyph() {
  return (
    <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden>
      <path d="M7 3h7l5 5v13H7z" />
      <path d="M14 3v5h5" />
      <path d="M10 12h6M10 15h6M10 18h4" />
      <path d="M9 9.2c0-.7.6-1.2 1.4-1.2.7 0 1.2.4 1.3.9M10.4 8v-.8M10.4 12v-.8M9.1 10.7c.1.6.6 1 1.3 1 .8 0 1.4-.5 1.4-1.2 0-1.4-2.7-.8-2.7-2.3" />
    </svg>
  );
}
