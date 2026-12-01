/**
 * @file supabase.ts
 * @brief Cliente Supabase OPCIONAL. Si faltan VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY la app corre 100 % en modo local (DEMO).
 * Aún NO está conectado a la capa de dominio: ver docs/PENDIENTES.md (conmutación del store a RPC).
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const supabaseConfigured = Boolean(url && key);
export const supabase: SupabaseClient | null = supabaseConfigured ? createClient(url as string, key as string) : null;
export const DATA_MODE: 'LOCAL_DEMO' | 'SUPABASE_PENDIENTE' = supabaseConfigured ? 'SUPABASE_PENDIENTE' : 'LOCAL_DEMO';
