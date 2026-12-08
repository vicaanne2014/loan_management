import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { menuFor } from "@/lib/rbac";
import AppLayout from "@/app/(app)/layout";
import { Sidebar } from "@/components/layout/sidebar";
import { Badge, btn, Card, Confidence, DownloadLink, inputCls, StatusBadge, TableWrap } from "@/components/ui";
import { STICKY_HEAD } from "@/components/facility-list";

const at = vi.hoisted(() => ({ path: "/leasing" }));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/session", () => ({
  requireSession: async () => ({
    user: { full_name: "Penguji", email: "uji@contoh.id", nik: "1", position: "Staf", group_name: "Treasury" },
    role: "TREASURY_ADMIN", roleLabel: "Penguji", roles: ["TREASURY_ADMIN"],
  }),
}));
vi.mock("@/app/auth-actions", () => ({ signOut: async () => {}, switchRole: async () => {} }));
vi.mock("next/navigation", () => ({ useRouter: () => ({}), usePathname: () => at.path, useSearchParams: () => new URLSearchParams() }));

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");
const css = read("src/app/globals.css");
const token = (name: string) => new RegExp(`--${name}:\\s*([^;]+);`).exec(css)?.[1].trim().toLowerCase() ?? "";

type Rgb = [number, number, number];
const rgb = (value: string, under: Rgb = [255, 255, 255]): Rgb => {
  const hex = /^#([0-9a-f]{6})$/i.exec(value);
  if (hex) return [0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16)) as Rgb;
  const [r, g, b, a = 1] = value.match(/[\d.]+/g)!.map(Number);
  return [r, g, b].map((c, i) => c * a + under[i] * (1 - a)) as Rgb;
};
const lum = (c: Rgb) => {
  const [r, g, b] = c.map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (fg: string, bg: string) => {
  const under = rgb(token(bg) || bg);
  const [a, b] = [lum(rgb(token(fg) || fg, under)), lum(under)].sort((x, y) => y - x);
  return (a + 0.05) / (b + 0.05);
};

const sources = (dir: string): string[] => readdirSync(join(process.cwd(), dir), { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? sources(`${dir}/${e.name}`) : e.name.endsWith(".tsx") ? [`${dir}/${e.name}`] : []);

describe("AC-1 warna dan huruf", () => {
  it.each([
    ["pama-blue", "#001d66"], ["pama-yellow", "#ffc53d"], ["canvas", "#f5f5f5"], ["surface", "#ffffff"],
    ["ink", "rgba(0, 0, 0, 0.88)"], ["ink-2", "rgba(0, 0, 0, 0.65)"], ["line", "rgba(0, 0, 0, 0.06)"],
    ["line-strong", "rgba(0, 0, 0, 0.15)"], ["nav-sub", "#b5f5ec"],
  ])("--%s = %s", (name, value) => expect(token(name)).toBe(value));

  it("huruf sistem, tanpa unduhan huruf web", () => {
    expect(read("src/app/layout.tsx")).not.toMatch(/next\/font|--font-(jakarta|plex)/);
    expect(token("font-sans")).toMatch(/^-apple-system, blinkmacsystemfont, "segoe ui"/);
    expect(css).not.toMatch(/--font-(jakarta|plex-mono)|@font-face|fonts\.googleapis/);
  });
});

describe("AC-2 kerangka aplikasi", () => {
  const nav = () => renderToStaticMarkup(createElement(Sidebar, { menu: menuFor("TREASURY_ADMIN") }));
  const link = (html: string, href: string) => new RegExp(`<a[^>]*href="${href}"[^>]*>`).exec(html)![0];

  it("header 64, sidebar navy 250, menu kecil navy", async () => {
    const html = renderToStaticMarkup(await AppLayout({ children: "isi" }));
    expect(/<header[^>]*>/.exec(html)![0]).toContain("h-16");
    const aside = /<aside[^>]*>/.exec(html)![0];
    for (const cls of ["w-[250px]", "bg-pama-blue", "top-16", "h-[calc(100dvh-64px)]"]) expect(aside).toContain(cls);
    expect(html.slice(html.indexOf("</main>"))).toMatch(/<div class="[^"]*bg-pama-blue[^"]*"><nav/);
  });

  it("item 40 tinggi radius 8, aktif kuning, sub menu tidak aktif #B5F5EC", () => {
    at.path = "/leasing";
    const html = nav();
    const active = link(html, "/leasing");
    for (const cls of ["h-10", "rounded-[8px]", "bg-pama-yellow", "text-pama-blue"]) expect(active).toContain(cls);
    expect(link(html, "/dashboard")).toContain("text-white");
    at.path = "/bank-loans/cash";
    expect(link(nav(), "/bank-loans/noncash-agreements")).toContain("text-nav-sub");
  });
});

describe("AC-3 ukuran dan sudut", () => {
  it("tombol dan isian 32, besar 40", () => {
    expect(btn("primary")).toContain("h-8 ");
    expect(btn("outline", "sm")).toContain("h-8 ");
    expect(btn("primary", "lg")).toContain("h-10 ");
    expect(inputCls.split(" ")).toContain("h-8");
    expect(renderToStaticMarkup(createElement(DownloadLink as React.FC<{ href?: string }>, { href: "/x", }, "Excel"))).toContain("h-8 ");
  });

  it("tidak ada kontrol 40 tinggi di luar menu dan login", () => {
    const stray = [...sources("src/app"), ...sources("src/components")]
      .filter((f) => !/login|sidebar|components\/ui\/index/.test(f))
      .filter((f) => /(?<![-\w])h-(10|11)(?![-\w])/.test(read(f)));
    expect(stray).toEqual([]);
  });

  it("radius 6 untuk kontrol, kartu, tabel; 4 untuk tag; 8 untuk dialog", () => {
    expect([token("radius-card"), token("radius-md"), token("radius-lg"), token("radius-xl"), token("radius-2xl")]).toEqual(["6px", "6px", "6px", "6px", "8px"]);
    expect(renderToStaticMarkup(createElement(Card as React.FC<{ href?: string }>, { }, "x"))).toContain("rounded-[var(--radius-card)]");
    expect(renderToStaticMarkup(createElement(TableWrap as React.FC<{ href?: string }>, { }, "x"))).toContain("rounded-xl");
    expect(renderToStaticMarkup(createElement(Badge as React.FC<{ href?: string }>, { }, "x"))).toMatch(/[" ]rounded-sm[" ]/);
  });

  it("tabel 12/20", () => {
    expect(css).toMatch(/\.tbl \{[^}]*font-size: 12px; line-height: 20px;/);
    expect(css).toMatch(/\.tbl\.tbl-tight \{ font-size: 12px; \}/);
    expect(css).toContain(".tbl th, .tbl td { font-size: inherit; line-height: inherit; }");
    expect(css).not.toMatch(/\.wp[^{]*\{[^}]*font-size: 12\.5px/);
  });
});

describe("AC-4 warna status", () => {
  it.each([
    ["blue", ["DRAFT"]],
    ["green", ["ACTIVE", "POSTED", "PAID", "PAID_OFF", "RELEASED", "SENT", "SUCCESS"]],
    ["yellow", ["PENDING_APPROVAL", "QUEUED"]],
    ["red", ["REJECTED", "OVERDUE", "EXPIRED", "REVERSED"]],
    ["magenta", ["CANCELLED"]],
  ])("%s", (tone, statuses) => {
    for (const status of statuses) {
      const html = renderToStaticMarkup(createElement(StatusBadge, { status }));
      expect(html, status).toContain(`bg-pama-${tone}-50`);
    }
  });
});

describe("AC-5 kontras dan fokus", () => {
  it.each([
    ["ink", "surface"], ["ink", "canvas"], ["muted", "surface"], ["muted", "canvas"], ["placeholder", "surface"],
    ["surface", "pama-blue"], ["nav-sub", "pama-blue"], ["pama-blue", "pama-yellow"], ["ink", "pama-yellow"],
    ["surface", "pama-red"], ["surface", "pama-green"], ["pama-blue", "pama-blue-50"], ["pama-green", "pama-green-50"],
    ["pama-yellow-700", "pama-yellow-50"], ["pama-red", "pama-red-50"], ["pama-magenta", "pama-magenta-50"],
    ["pama-purple", "pama-purple-50"], ["pama-orange", "pama-orange-50"],
  ])("%s di atas %s >= 4.5", (fg, bg) => expect(contrast(fg, bg)).toBeGreaterThanOrEqual(4.5));

  it("fokus keyboard terlihat, kuning di atas navy", () => {
    expect(css).toMatch(/:focus-visible \{ outline: 2px solid var\(--focus\)/);
    expect(css).toMatch(/\.nav-dark :focus-visible \{ outline-color: var\(--pama-yellow\)/);
    expect(contrast("focus", "surface")).toBeGreaterThanOrEqual(3);
    expect(contrast("pama-yellow", "pama-blue")).toBeGreaterThanOrEqual(3);
  });
});

describe("AC-6 judul tabel menempel di bawah header baru", () => {
  it("64 px", () => expect(STICKY_HEAD).toBe("xl:sticky xl:top-16 xl:z-10 print:static"));
});

describe("temuan review iterasi 1", () => {
  const views = [...sources("src/app"), ...sources("src/components")];

  it("cetak tidak mengunci ukuran atau arah kertas", () => expect(css).not.toMatch(/@page[^}]*size:/));

  it("tautan dan tombol bergaris tidak memakai tinggi dari padding", () => {
    const stray = views.filter((f) => /<(Link|button)\b.*rounded-lg border[^"`]* py-2(?![.\d])/.test(read(f)));
    expect(stray).toEqual([]);
  });

  it("tidak ada warna lama atau teks kuning terang di halaman", () => {
    const stray = views.filter((f) => /#(8a6a00|1c2c4f|3a5186|121d36|eef2f9|1b2d57|0b1a3a)|rgba\(18,32,66|text-pama-yellow-600/i.test(read(f)));
    expect(stray).toEqual([]);
  });

  it("tag menunggu konfirmasi berwarna kuning", () => {
    expect(renderToStaticMarkup(createElement(Confidence, { kind: "menunggu" }))).toContain("bg-pama-yellow-50");
  });
});
