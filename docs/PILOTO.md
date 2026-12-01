# Piloto de Rayocero Courts

## Preparar la base

En un proyecto Supabase de pruebas dedicado a Courts, abre SQL Editor y ejecuta `supabase/schema_completo.sql`. El archivo aplica el esquema y los permisos en una transacción. En una base con las migraciones 001–006 de Courts ya aplicadas, ejecuta solo `supabase/migrations/007_pilot_access.sql`. Si la base es compartida con Rayocero Carreras, revisa primero el inventario de objetos porque Courts usa nombres genéricos en el esquema público.

En Authentication → Users, crea las cuentas de prueba y verifica su UID. Para asignar el primer superadmin, sustituye el UUID de ejemplo por el UID de la cuenta correspondiente y ejecuta el bloque desde SQL Editor. El alcance global se reserva para administración general. Para personal operativo, asigna el UUID del torneo en `tournament_id`.

```sql
insert into public.staff_members(auth_user_id, tournament_id, role, display_name)
select u.id, null, 'SUPERADMIN'::public.role_t, 'Administrador de Courts'
from auth.users u
where u.id = '00000000-0000-0000-0000-000000000000'
  and not exists (
    select 1 from public.staff_members s
    where s.auth_user_id = u.id and s.tournament_id is null and s.role = 'SUPERADMIN'
  )
returning id, auth_user_id, role;
```

## Torneo de Valencia

Después de preparar el esquema base, ejecuta `supabase/seeds/rayocero_valencia_2026.sql` desde Supabase SQL Editor. El archivo crea un borrador con las 21 categorías y los IDs de Xporty. Para Máster, valida los niveles quinta o sexta y 41 años cumplidos al inicio del torneo. Confirma ese corte de edad antes de publicar.

## Verificación

La demo local se puede ejecutar con `npm ci`, `npm test` y `npm run dev`. Usa datos ficticios y el selector de roles de la aplicación. El reloj de la demo se fija antes de programar partidos, lo que permite cargarla en cualquier fecha.

Las pruebas SQL están en `supabase/tests/`. `pilot_access.sql` puede ejecutarse con psql como dueño del esquema en una base de pruebas. Crea sus propios datos y los revierte al terminar. `behavior.sql` está pensado para una base local descartable con identidad simulada.

## Estado de la integración

Este paquete prepara la base y el acceso inicial. La interfaz todavía funciona con el almacén local. El inicio de sesión, resolución de rol por torneo y persistencia de las pantallas en Supabase son la siguiente integración. Las funciones de caja y captura de resultados requieren completar validaciones de negocio antes de habilitarse para usuarios del navegador.

Para el piloto multiusuario, el flujo de aceptación es crear torneo, inscribir pareja, registrar y confirmar pago, hacer check-in, entregar kit y cargar y validar un resultado. Verifica en paralelo el aislamiento entre torneos, la lectura de los datos propios por jugador y el acceso a caja por rol.
