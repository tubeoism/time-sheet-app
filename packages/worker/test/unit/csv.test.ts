import { describe, expect, it } from 'vitest';
import { parseCsv, toCsv } from '../../src/lib/csv';

describe('CSV parsing', () => {
  it('reads a header and rows, trimming cells and skipping blank lines', () => {
    const r = parseCsv('code,name\r\nFIN, Finance \n\nOPS,Operations\n');
    expect(r.header).toEqual(['code', 'name']);
    expect(r.rows).toEqual([
      { line: 2, cells: { code: 'FIN', name: 'Finance' } },
      { line: 4, cells: { code: 'OPS', name: 'Operations' } },
    ]);
  });

  it('handles quotes, commas and line breaks inside quotes, and a UTF-8 BOM', () => {
    const r = parseCsv('\uFEFFname,description\n"Nguyễn, Văn A","line one\nline ""two"""\n');
    expect(r.header).toEqual(['name', 'description']);
    expect(r.rows[0].cells).toEqual({ name: 'Nguyễn, Văn A', description: 'line one\nline "two"' });
  });

  it('lower-cases and trims header names', () => {
    expect(parseCsv(' Email ,Full_Name\na@x.vn,A\n').header).toEqual(['email', 'full_name']);
  });

  it('reports an unclosed quote', () => {
    expect(() => parseCsv('a,b\n"x,y\n')).toThrow(/quote/);
  });

  it('writes CSV that reads back the same', () => {
    const text = toCsv(['code', 'name'], [['A1', 'Acme, Inc.'], ['B2', 'He said "hi"']]);
    const r = parseCsv(text);
    expect(r.rows.map((x) => x.cells)).toEqual([{ code: 'A1', name: 'Acme, Inc.' }, { code: 'B2', name: 'He said "hi"' }]);
  });
});
