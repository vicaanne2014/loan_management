/** "Hari ini" — dapat dikunci lewat LMS_TODAY untuk demo (seed disusun per 2026-09-24). */
export function today(): string {
  const fixed = process.env.LMS_TODAY;
  if (fixed && /^\d{4}-\d{2}-\d{2}$/.test(fixed)) return fixed;
  const wib = new Date(Date.now() + 7 * 3600_000);
  return wib.toISOString().slice(0, 10);
}
