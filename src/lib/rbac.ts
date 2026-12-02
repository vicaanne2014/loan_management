/**
 * Role & permission — role dikelola di PamaFix (AM-20). LMS hanya memetakan
 * role aktif ke 13 permission. Pemisahan tugas diperiksa PER RECORD (bukan per role).
 */
export const ROLES = [
  "TREASURY_ADMIN",
  "TREASURY_MANAGER",
  "PIC_INVOICE",
  "AUDITOR",
  "SYSTEM_ADMIN",
] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABEL: Record<Role, string> = {
  TREASURY_ADMIN: "Treasury Admin",
  TREASURY_MANAGER: "Treasury Manager",
  PIC_INVOICE: "PIC Invoice",
  AUDITOR: "Auditor",
  SYSTEM_ADMIN: "System Admin",
};

export const ROLE_DESC: Record<Role, string> = {
  TREASURY_ADMIN: "Memasukkan data: fasilitas, penarikan, pelunasan, amandemen",
  TREASURY_MANAGER: "Memfinalkan: posting, reversal, tutup fasilitas, parameter",
  PIC_INVOICE: "Menyetujui dan mengirim tagihan bunga ke PamaFix OTC",
  AUDITOR: "Melihat seluruh data dan laporan, tanpa mengubah apa pun",
  SYSTEM_ADMIN: "Parameter, master, integrasi, dan job — tidak menyentuh transaksi",
};

export const PERMISSIONS = [
  "master.read",
  "master.write",
  "rate.read",
  "rate.write",
  "facility.read",
  "facility.write",
  "facility.approve",
  "transaction.read",
  "transaction.write",
  "transaction.post",
  "invoice.approve",
  "config.write",
  "audit.read",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

const MATRIX: Record<Role, Permission[]> = {
  TREASURY_ADMIN: [
    "master.read", "master.write", "rate.read", "rate.write", "facility.read", "facility.write",
    "transaction.read", "transaction.write", "audit.read",
  ],
  TREASURY_MANAGER: [
    "master.read", "rate.read", "facility.read", "facility.approve", "transaction.read",
    "transaction.post", "config.write", "audit.read",
  ],
  PIC_INVOICE: ["master.read", "rate.read", "facility.read", "transaction.read", "invoice.approve", "audit.read"],
  AUDITOR: ["master.read", "rate.read", "facility.read", "transaction.read", "audit.read"],
  SYSTEM_ADMIN: [
    "master.read", "master.write", "rate.read", "rate.write", "facility.read", "transaction.read",
    "config.write", "audit.read",
  ],
};

export function permissionsOf(role: Role): Permission[] {
  return MATRIX[role];
}

export function can(role: Role | null | undefined, perm: Permission): boolean {
  return !!role && MATRIX[role].includes(perm);
}

export function isRole(v: unknown): v is Role {
  return typeof v === "string" && (ROLES as readonly string[]).includes(v);
}

export const PERMISSION_DESC: Record<Permission, string> = {
  "master.read": "Melihat related party",
  "master.write": "Melengkapi atribut, sync SAP, bank & lembaga leasing",
  "rate.read": "Melihat rate benchmark",
  "rate.write": "Input & impor rate",
  "facility.read": "Melihat fasilitas, ringkasan, laporan",
  "facility.write": "Buat/ubah fasilitas, gate, amandemen, bank loan, leasing",
  "facility.approve": "Menutup fasilitas",
  "transaction.read": "Melihat kertas kerja & pratinjau hitungan",
  "transaction.write": "Catat drawdown, pelunasan, verifikasi",
  "transaction.post": "Posting, kembalikan, dan reversal transaksi",
  "invoice.approve": "Setujui / tolak / kirim tagihan bunga",
  "config.write": "Ubah parameter sistem & aturan pengingat",
  "audit.read": "Jejak audit & log",
};

// ---------------------------------------------------------------- menu

export type MenuItem = {
  label: string;
  href: string;
  perm?: Permission;
  roles?: Role[];
};
export type MenuGroup = {
  key: string;
  label: string;
  icon: string;
  href?: string;
  perm?: Permission;
  roles?: Role[];
  items?: MenuItem[];
};

export const MENU: MenuGroup[] = [
  { key: "dashboard", label: "Dashboard", icon: "LayoutDashboard", href: "/dashboard" },
  {
    key: "master", label: "Master Data", icon: "Database",
    items: [
      { label: "Related Party", href: "/master/related-parties", perm: "master.read" },
      { label: "Reference Rate", href: "/master/reference-rates", perm: "rate.read" },
      { label: "Konfigurasi Sistem", href: "/master/configuration", perm: "master.read", roles: ["TREASURY_ADMIN", "TREASURY_MANAGER", "AUDITOR", "SYSTEM_ADMIN"] },
    ],
  },
  {
    key: "intercompany", label: "Intercompany Loan", icon: "Landmark",
    items: [
      { label: "Ringkasan Fasilitas", href: "/intercompany/summarize", perm: "facility.read" },
      { label: "Fasilitas", href: "/intercompany/facilities", perm: "facility.read" },
      { label: "Di Luar PAMA", href: "/intercompany/external", perm: "facility.read", roles: ["TREASURY_ADMIN", "TREASURY_MANAGER", "AUDITOR", "SYSTEM_ADMIN"] },
      { label: "Rekap Antar Anak", href: "/intercompany/subsidiary-loans", perm: "facility.read", roles: ["TREASURY_ADMIN", "TREASURY_MANAGER", "AUDITOR", "SYSTEM_ADMIN"] },
    ],
  },
  {
    key: "bank", label: "Bank Loan", icon: "Building2",
    items: [
      { label: "Bank Loan Tunai", href: "/bank-loans/cash", perm: "facility.read" },
      { label: "Fasilitas Non-Cash", href: "/bank-loans/noncash-agreements", perm: "facility.read" },
      { label: "Instrumen Non-Cash (lama)", href: "/bank-loans/noncash", perm: "facility.read" },
      { label: "Master Bank", href: "/bank-loans/banks", perm: "master.read" },
    ],
  },
  {
    key: "leasing", label: "Leasing", icon: "Truck",
    items: [
      { label: "Kontrak Leasing", href: "/leasing", perm: "facility.read" },
      { label: "Master Lembaga Leasing", href: "/leasing/lessors", perm: "master.read" },
    ],
  },
  {
    key: "monitoring", label: "Monitoring", icon: "BellRing",
    items: [
      { label: "Jatuh Tempo & Overdue", href: "/monitoring/due-dates", perm: "transaction.read" },
      { label: "Antrean Tagihan Bunga", href: "/monitoring/invoice-queue", perm: "transaction.read", roles: ["TREASURY_ADMIN", "TREASURY_MANAGER", "PIC_INVOICE", "AUDITOR"] },
      { label: "Log Pengingat", href: "/monitoring/reminders", perm: "transaction.read" },
    ],
  },
  { key: "reports", label: "Laporan", icon: "FileBarChart", href: "/reports", perm: "facility.read" },
  { key: "contracts", label: "Kontrak & Integrasi", icon: "Plug", href: "/integration-contracts", perm: "facility.read" },
  {
    key: "admin", label: "Administrasi", icon: "ShieldCheck",
    items: [
      { label: "User & Role", href: "/admin/users", perm: "audit.read", roles: ["TREASURY_ADMIN", "TREASURY_MANAGER", "AUDITOR", "SYSTEM_ADMIN"] },
      { label: "Jejak Audit", href: "/admin/audit-log", perm: "audit.read" },
      { label: "Monitoring Integrasi", href: "/admin/integrations", perm: "audit.read", roles: ["TREASURY_ADMIN", "TREASURY_MANAGER", "AUDITOR", "SYSTEM_ADMIN"] },
      { label: "Job Terjadwal", href: "/admin/jobs", perm: "audit.read", roles: ["AUDITOR", "SYSTEM_ADMIN"] },
    ],
  },
];

export function allowed(role: Role, item: { perm?: Permission; roles?: Role[] }): boolean {
  if (item.roles && !item.roles.includes(role)) return false;
  if (item.perm && !can(role, item.perm)) return false;
  return true;
}

export function menuFor(role: Role): MenuGroup[] {
  return MENU.filter((g) => allowed(role, g))
    .map((g) => ({ ...g, items: g.items?.filter((i) => allowed(role, i)) }))
    .filter((g) => g.href || (g.items && g.items.length > 0));
}
