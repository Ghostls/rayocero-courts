/**
 * @file time.ts
 * @brief Conversión fecha-hora de pared en una zona horaria (IANA) <-> epoch ms. Sin dependencias.
 * Los horarios se guardan SIEMPRE como instantes UTC y se muestran en la zona del torneo.
 */

function tzOffsetMs(tz: string, ts: number): number {
  const dtf = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const p: Record<string, string> = {};
  for (const part of dtf.formatToParts(new Date(ts))) p[part.type] = part.value;
  const asUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second));
  return asUtc - Math.floor(ts / 1000) * 1000;
}

export function addDays(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return dt.toISOString().slice(0, 10);
}

/** 'YYYY-MM-DD' + 'HH:mm' (o '24:00') en `tz` -> epoch ms. */
export function zonedToTs(date: string, time: string, tz: string): number {
  let d = date;
  let t = time;
  if (time === '24:00') {
    d = addDays(date, 1);
    t = '00:00';
  }
  const [y, m, dd] = d.split('-').map(Number) as [number, number, number];
  const [hh, mm] = t.split(':').map(Number) as [number, number];
  const guess = Date.UTC(y, m - 1, dd, hh, mm);
  const off = tzOffsetMs(tz, guess);
  let ts = guess - off;
  const off2 = tzOffsetMs(tz, ts);
  if (off2 !== off) ts = guess - off2;
  return ts;
}

export const fmtTime = (ts: number, tz: string): string => new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(ts));

export const fmtTime12 = (ts: number, tz: string): string => new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(ts));

export const fmtDay = (ts: number, tz: string): string => new Intl.DateTimeFormat('es-VE', { timeZone: tz, weekday: 'short', day: '2-digit', month: 'short' }).format(new Date(ts));

export const dateKey = (ts: number, tz: string): string => {
  const p: Record<string, string> = {};
  for (const part of new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(ts))) p[part.type] = part.value;
  return `${p.year}-${p.month}-${p.day}`;
};

export const fmtDateLong = (date: string): string => {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Intl.DateTimeFormat('es-VE', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(Date.UTC(y, m - 1, d)));
};
