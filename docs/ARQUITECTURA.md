# Arquitectura

## Capas
1. **Motor puro (`src/engine`)** — sin efectos ni UI, 100 % probado.
   - *Cuadros:* estructura base + mapa de resultados → `replay` determinista. La propagación es idempotente; corregir un resultado invalida en cascada los resultados posteriores cuyo cruce cambió y exige aprobación.
   - *Planificador:* validador exacto de restricciones (cancha/jugador/descanso/dependencias/árbitro/plazos), planificador voraz con orden topológico y re-planificación incremental.
   - *Pagos:* centavos enteros, tasa en micro-unidades, clave de idempotencia, referencia normalizada única, confirmación atómica.
2. **Dominio (`src/data/store.ts`)** — acciones con RBAC por permiso/deporte, auditoría, bloqueo optimista por versión, cola de avisos con consentimiento, deduplicación y agrupación. `moveMatch`: solapes de cancha/jugador, dependencias, cancha no disponible/otro deporte y partidos bloqueados **nunca** se fuerzan; descanso, árbitro y plazo admiten excepción justificada de rol autorizado.
3. **UI (`src/pages`, `src/ui`)** — React + Tailwind, HashRouter, PWA (manifest + service worker).
4. **Persistencia objetivo (`supabase`)** — PostgreSQL con RLS, RPC `SECURITY DEFINER` (`rpc_report_payment`, `rpc_confirm_payment`, `rpc_deliver_kit`, `rpc_record_result`, `rpc_claim_outbox`), restricción de exclusión anti-solape de canchas, kit único por jugador, referencia de pago única, auditoría inmutable.
5. **Optimizador (`scheduler-service`)** — CP-SAT: cobertura ponderada y luego makespan mínimo. Informa `OPTIMAL` solo si el solver lo prueba; con límite de tiempo devuelve `FEASIBLE` + cota.
6. **Avisos (`supabase/functions`)** — `whatsapp-dispatch` (cola con SKIP LOCKED, backoff) y `whatsapp-webhook` (firma HMAC, estados monótonos).

## Modos de datos
`LOCAL_DEMO` (actual): zustand + localStorage, rol por pestaña (sessionStorage). `SUPABASE` (por conectar): mismas acciones del dominio contra las RPC.

## Modelo de datos (resumen)
tournaments → categories → draws/registrations(pairs) → matches(courts, referees) · players → payments/kits/notification_outbox · audit_log (inmutable) · ranking_events · rulesets (FIP/ITF configurables).
