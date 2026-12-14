/** Letak endpoint integrasi. Belum disambungkan: app hanya menampilkan bentuk JSON-nya. */
export const ENDPOINTS = {
  sapJournal: { system: "SAP FI", method: "POST", path: "/api/sap/journal-entry", note: "Jurnal akrual. Balasan: journal_number." },
  sapSchedule: { system: "SAP FI", method: "POST", path: "/api/sap/due-from-schedule", note: "Jadwal angsuran. Balasan: journal_number." },
  otcInvoice: { system: "PamaFix OTC", method: "POST", path: "/api/otc/invoice-draft", note: "Draft invoice; pokok dan bunga terpisah." },
  email: { system: "Email", method: "POST", path: "/api/notification/email", note: "Pengingat jatuh tempo." },
  sapPartner: { system: "SAP BP", method: "GET", path: "/api/sap/business-partner/{bp_number}", note: "Nomor BP dan segmen related party." },
} as const;

export type EndpointKey = keyof typeof ENDPOINTS;

export function payload<T>(endpoint: EndpointKey, body: T) {
  const e = ENDPOINTS[endpoint];
  return { endpoint: `${e.method} ${e.path}`, system: e.system, connected: false, note: e.note, body };
}
