import type { SupabaseClient } from '@supabase/supabase-js';
import { Card } from '../../ui/kit';

export interface OfficialResult {
  source_row: number;
  category_id: string;
  category_label: string;
  phase_label: string;
  played_at: string;
  court_label: string;
  home_label: string;
  away_label: string;
  result_label: string;
  result_kind: 'SETS' | 'WO';
  match_id: string | null;
  match_number: number | null;
}

export async function readOfficialResults(db: SupabaseClient, params: {
  p_code?: string;
  p_tournament?: string;
  p_category?: string;
}, signal: AbortSignal) {
  const valencia = params.p_tournament === '51fa8b3c-b17d-4842-ba2d-8740ebfda0ff'
    || params.p_code?.trim().toUpperCase() === 'FVP1-VALENCIA-2026';
  if (valencia) {
    const result = await db.rpc('courts_valencia_order_results', params)
      .abortSignal(signal).returns<OfficialResult[]>();
    if (!result.error) return { rows: Array.isArray(result.data) ? result.data as OfficialResult[] : [], unavailable: false };
    if (result.error.code !== 'PGRST202' && result.error.code !== '42883')
      return { rows: [], unavailable: true };
  }
  const { data, error } = await db.rpc('courts_official_results', params)
    .abortSignal(signal).returns<OfficialResult[]>();
  const missing = error?.code === 'PGRST202' || error?.code === '42883';
  return { rows: Array.isArray(data) ? data : [], unavailable: !!error && !missing };
}

export function OfficialResultCard({ result, timeZone, tv = false }: {
  result: OfficialResult; timeZone: string; tv?: boolean;
}) {
  const time = new Intl.DateTimeFormat('es-VE', { timeZone, hour: '2-digit', minute: '2-digit' }).format(new Date(result.played_at));
  return <article className={tv ? 'rayocero-tv-result' : 'min-w-0'} aria-label={result.match_number === null ? `Resultado oficial de ${result.category_label}` : `Partido #${result.match_number}, resultado oficial`}>
    <Card className={tv ? 'rayocero-tv-result-card' : 'min-w-0 space-y-2 !p-3 sm:!p-4'}>
      <div className={tv ? 'rayocero-tv-result-meta' : 'flex flex-wrap gap-x-2 gap-y-1 text-xs text-white/70'}>
        <span>{result.category_label} · {result.phase_label}</span>
        <span>{result.court_label} · <time dateTime={result.played_at}>{time}</time></span>
      </div>
      <dl className={tv ? 'rayocero-tv-result-lines' : 'space-y-1 break-words text-sm'}>
        <div><dt className="sr-only">Local</dt><dd>{result.home_label}</dd></div>
        <div><dt className="sr-only">Visitante</dt><dd>{result.away_label}</dd></div>
        <div><dt className="sr-only">Resultado del Excel</dt><dd className={`font-mono font-bold text-lime ${tv ? 'rayocero-tv-score' : 'text-lg'}`}>{result.result_label}</dd></div>
      </dl>
    </Card>
  </article>;
}
