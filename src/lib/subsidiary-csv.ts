import Decimal from "decimal.js";

export const MAX_ROWS = 5000;
export const MAX_BYTES = 1_000_000;
export const COLUMNS = ["pemberi", "penerima", "mata_uang", "plafon", "outstanding", "jatuh_tempo"] as const;

export const OPTIONAL_COLUMNS = ["jenis", "margin"] as const;

const PLAIN_NUMBER = /^\d+(\.\d+)?$/;
const MAX_NAME = 200;
const FORMULA_START = /^[=+\-@\t\r]/;

export type SubsidiaryInput = {
  lender: string;
  borrower: string;
  currency: "IDR" | "USD";
  plafond: string;
  outstanding: string;
  maturity: string;
  lenderKey: string;
  borrowerKey: string;
  loanType?: "REVOLVING" | "TERM_LOAN";
  margin?: string;
};

export type RowResult = { line: number; ok: boolean; errors: string[]; value?: SubsidiaryInput };
export type CsvReport = { fatal?: string; rows: RowResult[] };

const keyOf = (name: string) => name.trim().toLowerCase();

function amount(label: string, value: string, errors: string[]): string | null {
  if (!PLAIN_NUMBER.test(value)) {
    errors.push(`${label} harus angka dengan titik sebagai desimal, tanpa koma, huruf, eksponen, atau pemisah ribuan.`);
    return null;
  }
  const [whole, fraction = ""] = value.split(".");
  if (whole.replace(/^0+(?=\d)/, "").length > 19) {
    errors.push(`${label} terlalu besar.`);
    return null;
  }
  if (fraction.length > 4) {
    errors.push(`${label} memuat maksimal 4 angka di belakang titik.`);
    return null;
  }
  return value;
}

function name(label: string, value: string, errors: string[]): string | null {
  const v = value.trim();
  if (!v) {
    errors.push(`${label} wajib diisi.`);
    return null;
  }
  if (v.length > MAX_NAME) {
    errors.push(`${label} terlalu panjang (maksimal ${MAX_NAME} karakter).`);
    return null;
  }
  if (FORMULA_START.test(v)) {
    errors.push(`${label} tidak boleh diawali tanda = + - atau @.`);
    return null;
  }
  return v;
}

function realDate(value: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return !!m && new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).toISOString().slice(0, 10) === value;
}

export function validateSubsidiaryRow(raw: Record<string, string | undefined>): { ok: true; value: SubsidiaryInput } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  const lender = name("Pemberi", raw.pemberi ?? "", errors);
  const borrower = name("Penerima", raw.penerima ?? "", errors);
  const currency = (raw.mata_uang ?? "").trim().toUpperCase();
  if (currency !== "IDR" && currency !== "USD") errors.push("Mata uang harus IDR atau USD.");
  const plafond = amount("Plafon", (raw.plafon ?? "").trim(), errors);
  const outstanding = amount("Outstanding", (raw.outstanding ?? "").trim(), errors);
  if (plafond !== null && !new Decimal(plafond).gt(0)) errors.push("Plafon harus lebih dari nol.");
  if (plafond !== null && outstanding !== null && new Decimal(outstanding).gt(plafond)) errors.push("Outstanding melebihi plafon.");
  const maturity = (raw.jatuh_tempo ?? "").trim();
  if (!realDate(maturity)) errors.push("Tanggal jatuh tempo bukan tanggal yang valid. Isi dengan format TTTT-BB-HH.");
  const jenis = (raw.jenis ?? "").trim().toUpperCase().replace(/[ -]/g, "_");
  if (jenis && jenis !== "REVOLVING" && jenis !== "TERM_LOAN") errors.push("Jenis harus Revolving atau Term Loan.");
  const margin = (raw.margin ?? "").trim();
  if (margin && !(PLAIN_NUMBER.test(margin) && new Decimal(margin).lte(50))) errors.push("Margin harus angka persen 0 sampai 50.");
  if (errors.length || lender === null || borrower === null || plafond === null || outstanding === null) return { ok: false, errors };
  return {
    ok: true,
    value: {
      lender, borrower, currency: currency as "IDR" | "USD", plafond, outstanding, maturity, lenderKey: keyOf(lender), borrowerKey: keyOf(borrower),
      ...(jenis ? { loanType: jenis as "REVOLVING" | "TERM_LOAN" } : {}), ...(margin ? { margin } : {}),
    },
  };
}

type CsvRecord = { line: number; cells: string[] };

function parseRecords(text: string): { records: CsvRecord[]; unclosed: boolean } {
  const records: CsvRecord[] = [];
  let cells: string[] = [];
  let cell = "";
  let quoted = false;
  let line = 1;
  let startLine = 1;
  let touched = false;
  const endRecord = () => {
    cells.push(cell);
    if (touched || cells.some((c) => c !== "") || cells.length > 1) records.push({ line: startLine, cells });
    cells = [];
    cell = "";
    touched = false;
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else {
        if (ch === "\n") line++;
        cell += ch;
      }
      continue;
    }
    if (ch === '"' && cell === "") {
      quoted = true;
      touched = true;
    } else if (ch === ",") {
      cells.push(cell);
      cell = "";
      touched = true;
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      endRecord();
      line++;
      startLine = line;
    } else {
      cell += ch;
    }
  }
  if (quoted) return { records, unclosed: true };
  if (cell !== "" || cells.length || touched) endRecord();
  return { records, unclosed: false };
}

export function readSubsidiaryCsv(input: string): CsvReport {
  const text = input.replace(/^﻿/, "");
  if (!text.trim()) return { fatal: "Berkas kosong.", rows: [] };
  const { records, unclosed } = parseRecords(text);
  if (unclosed) return { fatal: "Berkas rusak: ada tanda kutip yang tidak ditutup.", rows: [] };
  if (!records.length) return { fatal: "Berkas kosong.", rows: [] };

  const header = records[0].cells.map((c) => c.trim().toLowerCase());
  const repeated = header.find((c, i) => header.indexOf(c) !== i);
  if (repeated) return { fatal: `Judul kolom "${repeated}" ganda.`, rows: [] };
  const unknown = header.find((c) => !([...COLUMNS, ...OPTIONAL_COLUMNS] as readonly string[]).includes(c));
  if (unknown !== undefined) return { fatal: `Judul kolom "${unknown}" tidak dikenal. Kolom yang dipakai: ${COLUMNS.join(", ")}.`, rows: [] };
  const missing = COLUMNS.filter((c) => !header.includes(c));
  if (missing.length) return { fatal: `Judul kolom ${missing.join(", ")} tidak ada. Kolom yang dipakai: ${COLUMNS.join(", ")}.`, rows: [] };

  const data = records.slice(1);
  if (!data.length) return { fatal: "Tidak ada baris data di bawah judul kolom.", rows: [] };
  if (data.length > MAX_ROWS) return { fatal: `Berkas memuat lebih dari ${MAX_ROWS} baris. Pecah menjadi beberapa berkas.`, rows: [] };

  const seen = new Map<string, number>();
  const rows = data.map<RowResult>((rec) => {
    if (rec.cells.length !== header.length) {
      return { line: rec.line, ok: false, errors: [`Jumlah kolom ${rec.cells.length}, seharusnya ${header.length}.`] };
    }
    const raw: { [key: string]: string } = {};
    header.forEach((h, i) => (raw[h] = rec.cells[i]));
    const result = validateSubsidiaryRow(raw);
    if (!result.ok) return { line: rec.line, ok: false, errors: result.errors };
    const key = `${result.value.lenderKey}|${result.value.borrowerKey}|${result.value.currency}`;
    const first = seen.get(key);
    if (first !== undefined) return { line: rec.line, ok: false, errors: [`Pemberi, penerima, dan mata uang sama dengan baris ${first}. Satu berkas hanya boleh memuat satu baris per kunci.`] };
    seen.set(key, rec.line);
    return { line: rec.line, ok: true, errors: [], value: result.value };
  });
  return { rows };
}
