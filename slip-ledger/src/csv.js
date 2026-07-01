import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const SLIP_HEADERS = [
  "date",
  "amount",
  "fee",
  "type",
  "reference",
  "counterparty",
  "account_or_phone",
  "bank_or_app",
  "source_file",
];

const FAILURE_HEADERS = ["filename", "error"];

function escapeCsvField(value) {
  const str = value === undefined || value === null ? "" : String(value);
  if (/[",\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function toRow(fields) {
  return fields.map(escapeCsvField).join(",") + "\n";
}

export async function writeSlipsCsv(outputPath, slips) {
  await mkdir(path.dirname(outputPath), { recursive: true });
  const lines = [toRow(SLIP_HEADERS)];
  for (const slip of slips) {
    lines.push(
      toRow([
        slip.date_iso || slip.date_raw || "",
        slip.amount,
        slip.fee ?? 0,
        slip.transaction_type || "",
        slip.reference_id || "",
        slip.counterparty || "",
        slip.account_or_phone || "",
        slip.bank_or_app || "",
        slip.sourceFile || "",
      ]),
    );
  }
  await writeFile(outputPath, lines.join(""));
}

export async function writeFailuresCsv(outputPath, failures) {
  await mkdir(path.dirname(outputPath), { recursive: true });
  const lines = [toRow(FAILURE_HEADERS)];
  for (const failure of failures) {
    lines.push(toRow([failure.filename, failure.error]));
  }
  await writeFile(outputPath, lines.join(""));
}
