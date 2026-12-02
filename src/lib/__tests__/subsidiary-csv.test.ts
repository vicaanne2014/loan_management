import { describe, expect, it } from "vitest";
import { MAX_ROWS, readSubsidiaryCsv, validateSubsidiaryRow } from "@/lib/subsidiary-csv";

const HEADER = "pemberi,penerima,mata_uang,plafon,outstanding,jatuh_tempo";
const csv = (...lines: string[]) => [HEADER, ...lines].join("\n");

describe("AC-1 membaca dan memeriksa CSV rekap antar anak", () => {
  it("menerima baris yang sah dan menormalkan mata uang serta kunci", () => {
    const report = readSubsidiaryCsv(csv("PT Tuah Turangga Agung, PT ABB ,usd,25000000,8000000.5,2027-03-31"));
    expect(report.fatal).toBeUndefined();
    expect(report.rows).toHaveLength(1);
    expect(report.rows[0]).toMatchObject({
      line: 2, ok: true, errors: [],
      value: { lender: "PT Tuah Turangga Agung", borrower: "PT ABB", currency: "USD", plafond: "25000000", outstanding: "8000000.5", maturity: "2027-03-31", lenderKey: "pt tuah turangga agung", borrowerKey: "pt abb" },
    });
  });

  it("urutan kolom bebas dan huruf besar kecil pada judul diabaikan", () => {
    const report = readSubsidiaryCsv("JATUH_TEMPO,Outstanding,PLAFON,Mata_Uang,Penerima,Pemberi\n2027-03-31,10,100,IDR,B,A");
    expect(report.rows[0]).toMatchObject({ ok: true, value: { lender: "A", borrower: "B", plafond: "100", outstanding: "10" } });
  });

  it("membuang tanda urutan byte, menerima CRLF, bidang berkutip dengan koma, dan baris kosong", () => {
    const text = `﻿${HEADER}\r\n\r\n"PT A, Tbk",PT B,IDR,100,0,2027-01-01\r\n`;
    const report = readSubsidiaryCsv(text);
    expect(report.rows).toHaveLength(1);
    expect(report.rows[0]).toMatchObject({ line: 3, ok: true, value: { lender: "PT A, Tbk" } });
  });

  it("nomor baris mengikuti berkas walau ada baris kosong dan bidang berkutip lebih dari satu baris", () => {
    const text = `${HEADER}\n"PT A\nCabang",PT B,IDR,100,0,2027-01-01\n\nPT C,PT D,IDR,abc,0,2027-01-01`;
    const report = readSubsidiaryCsv(text);
    expect(report.rows.map((r) => [r.line, r.ok])).toEqual([[2, true], [5, false]]);
  });

  it.each([
    ["koma pemisah ribuan", "A,B,IDR,\"1,000\",0,2027-01-01", /plafon/i],
    ["eksponen", "A,B,IDR,1e9,0,2027-01-01", /plafon/i],
    ["huruf", "A,B,IDR,seratus,0,2027-01-01", /plafon/i],
    ["plafon nol", "A,B,IDR,0,0,2027-01-01", /plafon.*lebih dari nol/i],
    ["lebih dari 4 desimal", "A,B,IDR,100.12345,0,2027-01-01", /4 angka/i],
    ["terlalu banyak digit", `A,B,IDR,${"9".repeat(20)},0,2027-01-01`, /terlalu besar/i],
    ["outstanding negatif", "A,B,IDR,100,-1,2027-01-01", /outstanding/i],
    ["outstanding melebihi plafon", "A,B,IDR,100,100.0001,2027-01-01", /melebihi plafon/i],
    ["mata uang lain", "A,B,EUR,100,0,2027-01-01", /mata uang/i],
    ["tanggal mustahil", "A,B,IDR,100,0,2026-02-30", /tanggal/i],
    ["tanggal bukan format ISO", "A,B,IDR,100,0,31/12/2027", /tanggal/i],
    ["pemberi kosong", ",B,IDR,100,0,2027-01-01", /pemberi/i],
    ["penerima kosong", "A, ,IDR,100,0,2027-01-01", /penerima/i],
    ["nama berawalan rumus", "=1+1,B,IDR,100,0,2027-01-01", /diawali/i],
    ["nama sangat panjang", `${"x".repeat(201)},B,IDR,100,0,2027-01-01`, /terlalu panjang/i],
    ["jumlah kolom kurang", "A,B,IDR,100", /jumlah kolom/i],
  ])("menolak baris dengan %s dan menyebut alasannya", (_label, line, reason) => {
    const row = readSubsidiaryCsv(csv(line)).rows[0];
    expect(row.ok).toBe(false);
    expect(row.value).toBeUndefined();
    expect(row.errors.join(" ")).toMatch(reason);
  });

  it("melaporkan semua aturan yang gagal dalam satu baris", () => {
    const row = readSubsidiaryCsv(csv(",B,EUR,abc,0,2026-02-30")).rows[0];
    expect(row.errors.length).toBeGreaterThanOrEqual(4);
  });

  it("baris sah tetap lolos walau baris lain tidak sah", () => {
    const report = readSubsidiaryCsv(csv("A,B,IDR,100,0,2027-01-01", "C,D,IDR,x,0,2027-01-01", "E,F,USD,5,1,2027-06-30"));
    expect(report.rows.map((r) => r.ok)).toEqual([true, false, true]);
  });

  it("baris dengan kunci yang sama dalam satu berkas ditolak, termasuk beda huruf besar kecil dan spasi", () => {
    const report = readSubsidiaryCsv(csv("A,B,IDR,100,0,2027-01-01", " a ,b,idr,200,0,2027-01-01", "A,B,USD,100,0,2027-01-01"));
    expect(report.rows.map((r) => r.ok)).toEqual([true, false, true]);
    expect(report.rows[1].errors.join(" ")).toMatch(/sama dengan baris 2/);
  });

  it.each([
    ["kolom hilang", "pemberi,penerima,mata_uang,plafon,outstanding\nA,B,IDR,100,0", /jatuh_tempo/],
    ["kolom asing", `${HEADER},catatan\nA,B,IDR,100,0,2027-01-01,x`, /catatan/],
    ["kolom ganda", `${HEADER},plafon\nA,B,IDR,100,0,2027-01-01,5`, /ganda/i],
  ])("menghentikan berkas dengan judul bermasalah: %s", (_label, text, reason) => {
    const report = readSubsidiaryCsv(text);
    expect(report.fatal).toMatch(reason);
    expect(report.rows).toEqual([]);
  });

  it("berkas kosong, hanya judul, atau melebihi batas baris dihentikan", () => {
    expect(readSubsidiaryCsv("").fatal).toMatch(/kosong/i);
    expect(readSubsidiaryCsv(HEADER).fatal).toMatch(/tidak ada baris/i);
    const many = Array.from({ length: MAX_ROWS + 1 }, (_, i) => `A${i},B,IDR,100,0,2027-01-01`);
    expect(readSubsidiaryCsv(csv(...many)).fatal).toMatch(/lebih dari/i);
  });

  it("kutip yang tidak ditutup menghentikan berkas", () => {
    expect(readSubsidiaryCsv(`${HEADER}\n"A,B,IDR,100,0,2027-01-01`).fatal).toMatch(/kutip/i);
  });
});

describe("AC-3 pemeriksaan baris yang sama untuk isian manual", () => {
  it("memeriksa isian formulir dengan aturan yang sama", () => {
    expect(validateSubsidiaryRow({ pemberi: "A", penerima: "B", mata_uang: "IDR", plafon: "100", outstanding: "10", jatuh_tempo: "2027-01-01" })).toMatchObject({ ok: true });
    const bad = validateSubsidiaryRow({ pemberi: "A", penerima: "B", mata_uang: "IDR", plafon: "100", outstanding: "1000", jatuh_tempo: "2027-01-01" });
    expect(bad).toMatchObject({ ok: false });
  });
});
