# RAYOCERO COURTS

Plataforma de torneos de **pádel y tenis de playa** (Valkyron Group). Cinco interfaces (pública, jugador, gestión, mesa técnica, árbitros), cuadros, planificador de canchas, cobros RAYOCERO PAY, kits, avisos, ranking y reportes.

> **Estado real (leer primero):** la interfaz corre sobre un almacén **local en el navegador** (modo DEMO). El esquema SQL y las RPC están listos y probados en PostgreSQL 16, pero **no están conectados a la UI**. WhatsApp, validación bancaria y NFC reales están **pendientes de credenciales**. Detalle en `docs/PENDIENTES.md`.

## Arranque rápido
```bash
npm install
npm run dev          # http://localhost:5173  (datos demo: "RAYOCERO OPEN — EDICIÓN DEMO")
npm test             # 88 pruebas (motor de cuadros, planificador, pagos, puntuación, ranking, dominio)
npm run build        # tsc estricto + build de producción
```
Servicio optimizador (opcional):
```bash
cd scheduler-service && pip install -r requirements.txt && python -m pytest -q
uvicorn app.main:app --port 8000
```
Base de datos: consulta [la guía del piloto](docs/PILOTO.md) para instalar el SQL consolidado, asignar la primera cuenta y comprobar acceso por rol.

## Estructura
| Ruta | Contenido |
|---|---|
| `src/engine` | Cuadros (sorteo reproducible, propagación idempotente, correcciones auditadas), planificador con restricciones, puntuación, pagos en centavos, Elo |
| `src/data` | Almacén de dominio (RBAC, auditoría, bloqueo optimista, cola de avisos) y datos demo |
| `src/pages` | public · player · admin (panel, torneo, parejas, cuadros, calendario DnD, partidos, mesa, caja, kits, ranking, avisos, reportes, ajustes) |
| `supabase` | Migraciones, `schema_completo.sql`, pruebas SQL, Edge Functions de WhatsApp |
| `scheduler-service` | FastAPI + OR-Tools CP-SAT |
| `docs` | Arquitectura, operación y pendientes |

## Despliegue de una nueva versión (PowerShell)
```powershell
Expand-Archive -Path .\rayocero-courts.zip -DestinationPath .\rayocero-courts -Force
Set-Location .\rayocero-courts
npm install
npm test
npm run build
npm run preview   # o publicar la carpeta dist/ en tu hosting estático
```
