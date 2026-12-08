import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Loan Management — PamaFix", template: "%s · LMS PamaFix" },
  description: "Loan Management System — modul Funding PamaFix, PT Pamapersada Nusantara",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="id">
      <body>{children}</body>
    </html>
  );
}
