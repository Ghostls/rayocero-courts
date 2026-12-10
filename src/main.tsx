import React from 'react';
import ReactDOM from 'react-dom/client';
import { HashRouter, Route, Routes } from 'react-router-dom';
import PilotApp from './pages/pilot/PilotApp';
import { supabase } from './lib/supabase';
import './index.css';

const RayoceroTV = React.lazy(() => import('./pages/pilot/RayoceroTV'));

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <HashRouter>
      {supabase ? <Routes>
        <Route path="/tv/:code" element={<React.Suspense fallback={<p className="p-6" role="status">Cargando Rayocero TV…</p>}>
          <RayoceroTV db={supabase} />
        </React.Suspense>} />
        <Route path="*" element={<PilotApp db={supabase} />} />
      </Routes> : (
        <main className="mx-auto max-w-xl space-y-3 px-4 py-12">
          <h1 className="h-display text-2xl">Rayocero Courts</h1>
          <p role="alert" className="text-white/75">Falta configurar la conexión a Supabase. Revisa la URL del proyecto y la clave pública.</p>
        </main>
      )}
    </HashRouter>
  </React.StrictMode>,
);

// PWA: el service worker sólo cachea el shell; nunca escrituras (ver public/sw.js).
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => undefined);
  });
}
