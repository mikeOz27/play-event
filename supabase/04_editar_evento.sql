-- =========================================================
--  Amigo Navideño · v4: tipo de juego, cupo, detalles y editar evento
--  Ejecutar DESPUÉS de 03_eliminados.sql (se puede ejecutar varias veces).
-- =========================================================

-- Nuevas columnas del evento
alter table public.groups add column if not exists kind text not null default 'navidad';
alter table public.groups add column if not exists max_members int;
alter table public.groups add column if not exists notes text;

alter table public.groups drop constraint if exists groups_kind_check;
alter table public.groups add constraint groups_kind_check check (kind in ('navidad', 'secreto'));
alter table public.groups drop constraint if exists groups_max_members_check;
alter table public.groups add constraint groups_max_members_check check (max_members is null or max_members between 6 and 200);
alter table public.groups drop constraint if exists groups_notes_check;
alter table public.groups add constraint groups_notes_check check (char_length(notes) <= 300);

-- Crear evento (reemplaza la versión anterior de 4 parámetros)
drop function if exists public.create_group(text, text, text, date);
create or replace function public.create_group(
  p_name text, p_my_name text, p_budget text default null, p_date date default null,
  p_kind text default 'navidad', p_max int default null, p_notes text default null)
returns text language plpgsql security definer set search_path = public as $$
declare g uuid; c text;
begin
  if auth.uid() is null then raise exception 'Debes iniciar sesión'; end if;
  c := gen_code();
  insert into groups (name, code, owner_id, budget, event_date, kind, max_members, notes)
  values (trim(p_name), c, auth.uid(), nullif(trim(p_budget), ''), p_date,
          coalesce(p_kind, 'navidad'), p_max, nullif(trim(p_notes), ''))
  returning id into g;
  insert into members (group_id, user_id, name, avatar_url) values (g, auth.uid(), trim(p_my_name), my_avatar());
  return c;
end $$;

-- Editar evento (solo organizador). El cupo no puede quedar por debajo de los que ya están.
create or replace function public.update_group(
  p_group uuid, p_name text, p_budget text, p_date date,
  p_kind text, p_max int, p_notes text)
returns void language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not exists (select 1 from groups where id = p_group and owner_id = auth.uid()) then
    raise exception 'Solo el organizador puede editar el evento';
  end if;
  select count(*) into n from members where group_id = p_group;
  if p_max is not null and p_max < n then
    raise exception 'Ya hay % personas en el grupo: el cupo no puede ser menor', n;
  end if;
  update groups set
    name        = trim(p_name),
    budget      = nullif(trim(p_budget), ''),
    event_date  = p_date,
    kind        = coalesce(p_kind, kind),
    max_members = p_max,
    notes       = nullif(trim(p_notes), '')
  where id = p_group;
end $$;

-- Unirse: ahora también respeta el cupo
create or replace function public.join_group(p_code text, p_my_name text)
returns text language plpgsql security definer set search_path = public as $$
declare g groups;
begin
  if auth.uid() is null then raise exception 'Debes iniciar sesión'; end if;
  select * into g from groups where code = upper(trim(p_code));
  if not found then raise exception 'No existe un grupo con ese código'; end if;
  if exists (select 1 from members where group_id = g.id and user_id = auth.uid()) then
    return g.code;
  end if;
  if exists (select 1 from removed_members
             where group_id = g.id and user_id = auth.uid() and code_at_removal = g.code) then
    raise exception 'ELIMINADO: Fuiste eliminado de este grupo. Pide al organizador un nuevo código o enlace.';
  end if;
  if g.drawn_at is not null then
    raise exception 'El sorteo de este grupo ya se realizó. Pide al organizador que lo rehaga.';
  end if;
  if g.max_members is not null and (select count(*) from members where group_id = g.id) >= g.max_members then
    raise exception 'El grupo ya está lleno (% personas). Pide al organizador que amplíe el cupo.', g.max_members;
  end if;
  insert into members (group_id, user_id, name, avatar_url) values (g.id, auth.uid(), trim(p_my_name), my_avatar());
  delete from removed_members where group_id = g.id and user_id = auth.uid();
  return g.code;
end $$;

revoke execute on function public.create_group(text, text, text, date, text, int, text) from public, anon;
revoke execute on function public.update_group(uuid, text, text, date, text, int, text) from public, anon;
revoke execute on function public.join_group(text, text) from public, anon;
grant execute on function public.create_group(text, text, text, date, text, int, text) to authenticated;
grant execute on function public.update_group(uuid, text, text, date, text, int, text) to authenticated;
grant execute on function public.join_group(text, text) to authenticated;

notify pgrst, 'reload schema';
