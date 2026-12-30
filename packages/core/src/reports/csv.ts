// CSV files for spreadsheets (Excel, Google Sheets). Pure: no database, safe anywhere.
// - UTF-8 with a byte order mark, so Excel shows Urdu and other non-English names correctly.
// - CRLF line endings and RFC 4180 quoting (commas, quotes and line breaks inside values).
// - Formula protection: a text value starting with = + - @ (or a tab or carriage return) gets a
//   leading ' so a spreadsheet shows it as text instead of running it (CSV injection).

export type CsvValue = string | number | null | undefined;

const RISKY_START = /^[=+\-@\t\r]/;
// A plain number such as "-12.50" (money from csvMoney) is data, not a formula.
const PLAIN_NUMBER = /^-?\d+(\.\d+)?$/;

/** One cell. Numbers are written as they are; text is protected and quoted when needed. */
export function csvCell(value: CsvValue): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "";
  const text = RISKY_START.test(value) && !PLAIN_NUMBER.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/** A whole file: header row, then rows, with the byte order mark first. */
export function toCsv(header: readonly string[], rows: readonly (readonly CsvValue[])[]): string {
  const lines = [header, ...rows].map((r) => r.map(csvCell).join(","));
  return `﻿${lines.join("\r\n")}\r\n`;
}

/** Minor units as a plain decimal for a spreadsheet: 50000 -> "500.00", -1250 -> "-12.50". */
export function csvMoney(minor: number): string {
  const sign = minor < 0 ? "-" : "";
  const abs = Math.abs(minor);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}
