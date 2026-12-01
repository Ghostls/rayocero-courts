# Pendientes y límites (lista honesta)

| Tema | Estado |
|---|---|
| UI ↔ Supabase | **No conectada.** La UI usa almacén local (DEMO). SQL/RPC probados en PG16 (`supabase/tests/behavior.sql`). |
| Autenticación / OTP | **No implementada.** El rol de la UI es un simulador; en producción debe venir de Supabase Auth + RLS. |
| WhatsApp Business | Edge Functions escritas, **no probadas contra Meta**. Requieren token, phone id, plantillas aprobadas y webhook configurado. |
| Pago Móvil / QR / NFC | Conciliación manual con referencia única. **Sin validación bancaria ni lectura NFC reales** (requiere convenio/API del banco y hardware). |
| Reglas FIP/ITF | Rulesets configurables sembrados en `006_seed_rulesets.sql`; **verificar contra el reglamento vigente** antes de usar en competencia. |
| Optimizador CP-SAT | Servicio probado (11 pruebas) pero **la UI aún usa el planificador local**; falta cablear `VITE_SCHEDULER_URL`. |
| PWA offline | Cachea la aplicación; **no hay cola de escrituras offline** ni sincronización. |
| Rendimiento | Probado con el torneo demo (56 parejas, 9 canchas); sin pruebas de carga multiusuario real. |
| Pruebas E2E | Verificación manual con Playwright (rutas, inscripción, DnD); no incluidas como suite automática. |
