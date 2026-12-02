import type { Context } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../env';
import { HttpError } from './util';

export async function body<T extends z.ZodType>(c: Context<AppEnv>, schema: T): Promise<z.infer<T>> {
  const raw = await c.req.json().catch(() => null);
  const r = schema.safeParse(raw ?? {});
  if (!r.success) {
    const first = r.error.issues[0];
    const field = first?.path.join('.') ?? '';
    throw new HttpError(400, 'validation', first ? (field ? `${(field[0]!.toUpperCase() + field.slice(1)).replace(/_/g, ' ')} ${first.message}` : first.message) : 'Invalid request', r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  }
  return r.data;
}

export const str = (max = 200) => z.string().trim().max(max);
export const reqStr = (max = 200) => z.string().trim().min(1, 'is required').max(max);
export const optStr = (max = 200) => z.string().trim().max(max).optional();
export const email = z.string().trim().toLowerCase().email('must be a valid email').max(254);
export const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'must be a date');
export const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'must be a time');
export const idList = z.array(z.string().max(40)).max(2000);

export function pageParams(c: Context<AppEnv>, defaultSize = 50) {
  const page = Math.max(1, Number(c.req.query('page') ?? 1) || 1);
  const size = Math.min(200, Math.max(1, Number(c.req.query('page_size') ?? defaultSize) || defaultSize));
  return { page, size, offset: (page - 1) * size };
}

/** Minimal RFC 4180 CSV parser (quoted fields, escaped quotes, CRLF). */
export function parseCsv(text: string, keepBlank = false): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], field = '', q = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (q) {
      if (ch === '"') { if (s[i + 1] === '"') { field += '"'; i++; } else q = false; }
      else field += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (keepBlank || row.some((f) => f.trim() !== '')) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== '')) rows.push(row);
  return rows;
}
/** CSV cell with formula-injection protection for spreadsheet apps. */
export function csvCell(v: unknown): string {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s) && !/^\+\d{8,15}$/.test(s)) s = `'${s}`; // phone numbers in E.164 are safe and must stay machine-readable
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
export const toCsv = (rows: unknown[][]) => rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
