import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY) as string | undefined;

if (key?.startsWith('sb_secret_')) throw new Error('Usa la clave pública de Courts en la configuración del frontend.');

export const supabaseConfigured = Boolean(url && key);
export const supabase: SupabaseClient | null = supabaseConfigured ? createClient(url as string, key as string) : null;
export const DATA_MODE = supabaseConfigured ? 'SUPABASE_PILOTO' : 'LOCAL_DEMO';
