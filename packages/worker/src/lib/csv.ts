// Small RFC 4180 CSV reader/writer: quotes, commas and line breaks in quotes, BOM.

export interface CsvRow {
  /** 1-based line number in the file where the row starts (header is line 1). */
  line: number;
  cells: Record<string, string>;
}

export interface CsvTable {
  header: string[];
  rows: CsvRow[];
}

function records(text: string): { line: number; fields: string[] }[] {
  const out: { line: number; fields: string[] }[] = [];
  let field = '';
  let fields: string[] = [];
  let inQuotes = false;
  let line = 1;
  let startLine = 1;
  let i = 0;
  const endRecord = () => {
    fields.push(field);
    out.push({ line: startLine, fields });
    fields = [];
    field = '';
  };
  while (i < text.length) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
        inQuotes = false; i++; continue;
      }
      if (ch === '\n') line++;
      field += ch; i++; continue;
    }
    if (ch === '"') { inQuotes = true; i++; continue; }
    if (ch === ',') { fields.push(field); field = ''; i++; continue; }
    if (ch === '\r') { i++; continue; }
    if (ch === '\n') { endRecord(); line++; startLine = line; i++; continue; }
    field += ch; i++;
  }
  if (inQuotes) throw new Error(`Unclosed quote starting on line ${startLine}`);
  if (field !== '' || fields.length) endRecord();
  return out;
}

export function parseCsv(text: string): CsvTable {
  const recs = records(text.replace(/^﻿/, ''));
  const headerRec = recs.shift();
  if (!headerRec) return { header: [], rows: [] };
  const header = headerRec.fields.map((h) => h.trim().toLowerCase());
  const rows: CsvRow[] = [];
  for (const r of recs) {
    if (r.fields.every((f) => f.trim() === '')) continue;
    const cells: Record<string, string> = {};
    header.forEach((h, idx) => { if (h) cells[h] = (r.fields[idx] ?? '').trim(); });
    rows.push({ line: r.line, cells });
  }
  return { header, rows };
}

const quote = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

export function toCsv(header: string[], rows: (string | number | null | undefined)[][]): string {
  return [header, ...rows].map((r) => r.map((v) => quote(v === null || v === undefined ? '' : String(v))).join(',')).join('\r\n') + '\r\n';
}
