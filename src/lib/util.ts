export const uid = (prefix: string): string => `${prefix}_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36).slice(-4)}`;

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function shortCode(prefix: string, len = 6): string {
  let s = '';
  for (let i = 0; i < len; i++) s += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
  return `${prefix}-${s}`;
}

export const normDoc = (s: string | null | undefined): string | null => {
  const v = (s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  return v || null;
};

/** Teléfonos venezolanos: deja sólo dígitos y normaliza 0414… / +58414… a 58414… */
export const normPhone = (s: string | null | undefined): string | null => {
  let v = (s ?? '').replace(/\D/g, '');
  if (!v) return null;
  if (v.startsWith('0')) v = '58' + v.slice(1);
  return v;
};

export const cx = (...c: (string | false | null | undefined)[]): string => c.filter(Boolean).join(' ');

export function toCsv(rows: (string | number | null | undefined)[][]): string {
  const esc = (v: string | number | null | undefined) => {
    const s = v == null ? '' : String(v);
    return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '﻿' + rows.map((r) => r.map(esc).join(',')).join('\n');
}

export function downloadText(filename: string, text: string, mime = 'text/csv;charset=utf-8'): void {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export class DomainError extends Error {
  constructor(public code: string, message: string) {
    super(message);
    this.name = 'DomainError';
  }
}
