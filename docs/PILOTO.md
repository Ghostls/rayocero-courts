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

## Activar la conexión

1. Comprueba que Valencia y los roles ya existen en la base. Ejecuta `supabase/migrations/008_valencia_pilot_operations.sql` desde SQL Editor.
2. Copia `.env.example` a `.env.local`. Configura `VITE_SUPABASE_URL` y `VITE_SUPABASE_PUBLISHABLE_KEY` con los datos públicos de Courts.
3. Ejecuta `npm ci` y `npm run dev`. Reinicia Vite después de editar las variables. Con Supabase configurado, la aplicación abre el piloto de Valencia.
4. Prueba con cuentas distintas en dos ventanas privadas. Desde Mesa inscribe una pareja ficticia y registra una llegada. Desde Kits pulsa Actualizar, verifica la llegada y ensaya la entrega cuando Dirección haya configurado el stock y se cumpla la regla del torneo. Desde Caja verifica que puedes consultar los movimientos y que la pantalla de Mesa no se muestra.

El piloto conecta inicio y cierre de sesión, categorías, inscripciones de mesa, llegadas y entrega de kits. Caja, calendario y marcadores funcionan en consulta. Faltan la carga de parejas ya inscritas en Xporty, la configuración de canchas y horarios, el sorteo, la captura y validación de resultados y el cobro. El torneo en borrador se mantiene visible para el personal autorizado.

## Comparación en paralelo

Usa los mismos casos representativos en ambos sistemas y anota tiempo por tarea, correcciones necesarias y discrepancias entre operadores. Incluye una pareja duplicada, una inscripción de Máster de nivel no permitido, una llegada registrada desde dos sesiones y una entrega de kit. Mantén Xporty como registro oficial mientras validas el piloto.

## Cuentas reales y registro de jugadores

Aplica `009_courts_player_accounts.sql` después de la migración 008. En Supabase Auth, habilita el registro con correo y la confirmación por correo, y añade la URL de la aplicación a las URLs permitidas de redirección. Prueba el correo y la redirección con una cuenta propia antes de anunciar el registro.

En Courts, el jugador crea su cuenta, confirma el correo e inicia sesión. Al activar su perfil recibe su identificación de Jugador. Para el personal, Supabase Auth identifica al usuario y Courts consulta `staff_members` para determinar el rol y el torneo. El registro de jugador nunca asigna permisos de personal. Un perfil nuevo empieza sin inscripciones y su alta no vincula parejas que ya existan en Mesa o Xporty.

Sin credenciales públicas de Supabase, la aplicación muestra un aviso de configuración. El simulador de roles queda disponible únicamente en desarrollo mediante `VITE_COURTS_DEMO=true` con las variables de Supabase vacías.
