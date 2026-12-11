-- =========================================================
--  Amigo Navideño · esquema de base de datos para Supabase
--  Pega todo este archivo en: Supabase > SQL Editor > New query > Run
-- =========================================================

-- ---------- Tablas ----------
create table if not exists public.groups (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(name) between 1 and 80),
  code        text not null unique,
  owner_id    uuid not null references auth.users(id) on delete cascade,
  budget      text check (char_length(budget) <= 40),
  event_date  date,
  drawn_at    timestamptz,
  created_at  timestamptz not null default now()
);

create table if not exists public.members (
  group_id  uuid not null references public.groups(id) on delete cascade,
  user_id   uuid not null references auth.users(id) on delete cascade,
  name      text not null check (char_length(name) between 1 and 60),
  wishlist  text not null default '' check (char_length(wishlist) <= 1000),
  joined_at timestamptz not null default now(),
  primary key (group_id, user_id)
);

create table if not exists public.assignments (
  group_id    uuid not null,
  giver_id    uuid not null,
  receiver_id uuid not null,
  primary key (group_id, giver_id),
  foreign key (group_id, giver_id)    references public.members(group_id, user_id) on delete cascade,
  foreign key (group_id, receiver_id) references public.members(group_id, user_id) on delete cascade,
  check (giver_id <> receiver_id)
);

-- ---------- Seguridad (Row Level Security) ----------
-- Nadie puede leer/escribir directamente salvo lo permitido aquí.
-- Los sorteos NO se pueden leer directamente: solo vía my_match(),
-- que devuelve únicamente a quién te tocó a ti. Ni el organizador ve el resto.
alter table public.groups      enable row level security;
alter table public.members     enable row level security;
alter table public.assignments enable row level security;

revoke all on public.groups, public.members, public.assignments from anon, authenticated;
grant select on public.groups  to authenticated;
grant select on public.members to authenticated;
grant update (name, wishlist) on public.members to authenticated;

create or replace function public.is_member(g uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from members where group_id = g and user_id = auth.uid());
$$;

drop policy if exists "miembros ven su grupo" on public.groups;
create policy "miembros ven su grupo" on public.groups
  for select to authenticated using (public.is_member(id));

drop policy if exists "miembros ven participantes" on public.members;
create policy "miembros ven participantes" on public.members
  for select to authenticated using (public.is_member(group_id));

drop policy if exists "editar mis datos" on public.members;
create policy "editar mis datos" on public.members
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- ---------- Funciones ----------
create or replace function public.gen_code()
returns text language plpgsql set search_path = public as $$
declare
  chars text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  c text;
begin
  loop
    c := '';
    for i in 1..6 loop
      c := c || substr(chars, 1 + floor(random() * length(chars))::int, 1);
    end loop;
    exit when not exists (select 1 from groups where code = c);
  end loop;
  return c;
end $$;

-- Crear grupo (quien lo crea es el organizador y también participa)
create or replace function public.create_group(p_name text, p_my_name text, p_budget text default null, p_date date default null)
returns text language plpgsql security definer set search_path = public as $$
declare g uuid; c text;
begin
  if auth.uid() is null then raise exception 'Debes iniciar sesión'; end if;
  c := gen_code();
  insert into groups (name, code, owner_id, budget, event_date)
  values (trim(p_name), c, auth.uid(), nullif(trim(p_budget), ''), p_date)
  returning id into g;
  insert into members (group_id, user_id, name) values (g, auth.uid(), trim(p_my_name));
  return c;
end $$;

-- Unirse con el código del grupo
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
  if g.drawn_at is not null then
    raise exception 'El sorteo de este grupo ya se realizó. Pide al organizador que lo rehaga.';
  end if;
  insert into members (group_id, user_id, name) values (g.id, auth.uid(), trim(p_my_name));
  return g.code;
end $$;

-- Sorteo: se hace en el servidor, nadie ve los resultados de otros.
-- Mezcla al azar y forma un círculo (A→B→C→...→A): nadie se regala a sí mismo.
create or replace function public.draw_group(p_group uuid)
returns void language plpgsql security definer set search_path = public as $$
declare ids uuid[]; n int;
begin
  if not exists (select 1 from groups where id = p_group and owner_id = auth.uid()) then
    raise exception 'Solo el organizador puede hacer el sorteo';
  end if;
  select array_agg(user_id order by random()) into ids from members where group_id = p_group;
  n := coalesce(array_length(ids, 1), 0);
  if n < 3 then raise exception 'Se necesitan al menos 3 participantes'; end if;
  delete from assignments where group_id = p_group;
  insert into assignments (group_id, giver_id, receiver_id)
    select p_group, ids[i], ids[(i % n) + 1] from generate_series(1, n) as i;
  update groups set drawn_at = now() where id = p_group;
end $$;

-- Deshacer el sorteo (para agregar a alguien que faltó)
create or replace function public.reset_draw(p_group uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from groups where id = p_group and owner_id = auth.uid()) then
    raise exception 'Solo el organizador puede deshacer el sorteo';
  end if;
  delete from assignments where group_id = p_group;
  update groups set drawn_at = null where id = p_group;
end $$;

-- ¿A quién me tocó? (solo devuelve TU resultado)
create or replace function public.my_match(p_group uuid)
returns table (name text, wishlist text) language sql stable security definer set search_path = public as $$
  select m.name, m.wishlist
  from assignments a
  join members m on m.group_id = a.group_id and m.user_id = a.receiver_id
  where a.group_id = p_group and a.giver_id = auth.uid();
$$;

-- Quitar a un participante (solo organizador, antes del sorteo)
create or replace function public.remove_member(p_group uuid, p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from groups where id = p_group and owner_id = auth.uid()) then
    raise exception 'Solo el organizador puede quitar participantes';
  end if;
  if exists (select 1 from groups where id = p_group and drawn_at is not null) then
    raise exception 'Primero deshaz el sorteo';
  end if;
  if p_user = auth.uid() then raise exception 'El organizador no puede quitarse'; end if;
  delete from members where group_id = p_group and user_id = p_user;
end $$;

-- Eliminar grupo completo (solo organizador)
create or replace function public.delete_group(p_group uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  delete from groups where id = p_group and owner_id = auth.uid();
  if not found then raise exception 'Solo el organizador puede eliminar el grupo'; end if;
end $$;

-- ---------- Permisos de ejecución ----------
revoke execute on function public.gen_code() from public, anon, authenticated;
revoke execute on function public.is_member(uuid) from public, anon;
revoke execute on function public.create_group(text, text, text, date) from public, anon;
revoke execute on function public.join_group(text, text) from public, anon;
revoke execute on function public.draw_group(uuid) from public, anon;
revoke execute on function public.reset_draw(uuid) from public, anon;
revoke execute on function public.my_match(uuid) from public, anon;
revoke execute on function public.remove_member(uuid, uuid) from public, anon;
revoke execute on function public.delete_group(uuid) from public, anon;

grant execute on function public.is_member(uuid) to authenticated;
grant execute on function public.create_group(text, text, text, date) to authenticated;
grant execute on function public.join_group(text, text) to authenticated;
grant execute on function public.draw_group(uuid) to authenticated;
grant execute on function public.reset_draw(uuid) to authenticated;
grant execute on function public.my_match(uuid) to authenticated;
grant execute on function public.remove_member(uuid, uuid) to authenticated;
grant execute on function public.delete_group(uuid) to authenticated;
