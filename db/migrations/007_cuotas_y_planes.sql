-- 007: plan de cada persona y contador diario de usos de IA (límite de escaneos y de consejos por día).
--
-- Los servicios de IA son el gasto variable de la app: cada foto y cada consejo cuesta. En vez de
-- pedirle a cada persona su propia clave, se pone un cupo diario gratis y un plan premium con más.
-- El cobro del premium NO existe (es un trabajo de clase): `plan` lo cambia el equipo a mano.
--
-- Aditiva: no se toca nada existente y el código que no conoce esta migración sigue funcionando
-- (la cuota falla «abierta»: si no puede leer su plan, deja pasar).

alter table public.app_users
  add column plan text not null default 'free' check (plan in ('free', 'premium'));

-- Una fila por persona, día y métrica. El día se cuenta en hora de Lima (UTC-5, sin horario de verano).
create table public.usage_daily (
  user_id uuid   not null references public.app_users (id) on delete cascade,
  day     date   not null,
  metric  text   not null check (metric in ('scan_ia', 'insights_ia')),
  used    integer not null default 0 check (used >= 0),
  primary key (user_id, day, metric)
);

-- Para borrar de una vez los días viejos (no hace falta guardar el historial de cupos).
create index idx_usage_daily_day on public.usage_daily (day);

alter table public.usage_daily enable row level security;
revoke all on table public.usage_daily from anon, authenticated;
