import { defineConfig } from 'vitest/config';
import { loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.');
  const key = env.VITE_SUPABASE_PUBLISHABLE_KEY || env.VITE_SUPABASE_ANON_KEY;
  if (key && !key.startsWith('sb_publishable_')) {
    let role: string | undefined;
    try {
      const payload = (key.split('.')[1] ?? '').replaceAll('-', '+').replaceAll('_', '/');
      role = JSON.parse(atob(payload)).role;
    } catch {
      // La configuración solo admite claves públicas válidas.
    }
    if (role !== 'anon') throw new Error('Configura una clave publishable o anon para Courts.');
  }
  return {
    plugins: [react()],
    test: {
      environment: 'node',
      include: ['src/**/*.test.ts'],
    },
  };
});
