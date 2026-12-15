-- =========================================================
--  Amigo Navideño · v3: participantes eliminados y nuevo código
--  Ejecutar DESPUÉS de 02_perfil_fotos.sql (se puede ejecutar varias veces).
-- =========================================================

-- Quién fue eliminado de qué grupo y con qué código estaba el grupo en ese momento.
-- Mientras el grupo conserve ese código, la persona no puede volver a unirse.
create table if not exists public.removed_members (
  group_id        uuid not null references public.groups(id) on delete cascade,
  user_id         uuid not null references auth.users(id) on delete cascade,
  group_name      text not null,
  code_at_removal text not null,
  removed_at      timestamptz not null default now(),
  primary key (group_id, user_id)
);
alter table public.removed_members enable row level security;
revoke all on public.removed_members from anon, authenticated;

-- Quitar participante: el organizador puede hacerlo siempre.
-- Si el sorteo ya se hizo, se deshace (hay que volver a sortear).
create or replace function public.remove_member(p_group uuid, p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
declare g groups;
begin
  select * into g from groups where id = p_group and owner_id = auth.uid();
  if not found then raise exception 'Solo el organizador puede quitar participantes'; end if;
  if p_user = auth.uid() then raise exception 'El organizador no puede quitarse'; end if;
  if not exists (select 1 from members where group_id = p_group and user_id = p_user) then
    raise exception 'Esa persona ya no está en el grupo';
  end if;
  if g.drawn_at is not null then
    delete from assignments where group_id = p_group;
    update groups set drawn_at = null where id = p_group;
  end if;
  delete from members where group_id = p_group and user_id = p_user;
  insert into removed_members (group_id, user_id, group_name, code_at_removal)
  values (p_group, p_user, g.name, g.code)
  on conflict (group_id, user_id) do update
    set code_at_removal = excluded.code_at_removal, group_name = excluded.group_name, removed_at = now();
end $$;

-- Unirse: bloquea a quien fue eliminado mientras el código no cambie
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
  insert into members (group_id, user_id, name, avatar_url) values (g.id, auth.uid(), trim(p_my_name), my_avatar());
  delete from removed_members where group_id = g.id and user_id = auth.uid();
  return g.code;
end $$;

-- Nuevo código (el anterior deja de funcionar)
create or replace function public.new_code(p_group uuid)
returns text language plpgsql security definer set search_path = public as $$
declare c text;
begin
  if not exists (select 1 from groups where id = p_group and owner_id = auth.uid()) then
    raise exception 'Solo el organizador puede cambiar el código';
  end if;
  c := gen_code();
  update groups set code = c where id = p_group;
  return c;
end $$;

-- ¿Qué pasa con este código para mí? member | removed | not_member | not_found
create or replace function public.group_access(p_code text)
returns table (status text, group_name text) language plpgsql stable security definer set search_path = public as $$
declare g groups; r removed_members;
begin
  select * into g from groups where code = upper(trim(p_code));
  if not found then
    -- Puede que el código haya cambiado después de eliminarte
    select * into r from removed_members where user_id = auth.uid() and code_at_removal = upper(trim(p_code))
      order by removed_at desc limit 1;
    if found then return query select 'removed'::text, r.group_name; return; end if;
    return query select 'not_found'::text, null::text; return;
  end if;
  if exists (select 1 from members where group_id = g.id and user_id = auth.uid()) then
    return query select 'member'::text, g.name; return;
  end if;
  if exists (select 1 from removed_members where group_id = g.id and user_id = auth.uid()) then
    return query select 'removed'::text, g.name; return;
  end if;
  return query select 'not_member'::text, null::text;
end $$;

-- Avisos para el inicio: grupos de los que me eliminaron
create or replace function public.my_removals()
returns table (group_name text, removed_at timestamptz) language sql stable security definer set search_path = public as $$
  select r.group_name, r.removed_at from removed_members r
  where r.user_id = auth.uid()
    and not exists (select 1 from members m where m.group_id = r.group_id and m.user_id = r.user_id)
  order by r.removed_at desc;
$$;

revoke execute on function public.remove_member(uuid, uuid) from public, anon;
revoke execute on function public.join_group(text, text) from public, anon;
revoke execute on function public.new_code(uuid) from public, anon;
revoke execute on function public.group_access(text) from public, anon;
revoke execute on function public.my_removals() from public, anon;
grant execute on function public.remove_member(uuid, uuid) to authenticated;
grant execute on function public.join_group(text, text) to authenticated;
grant execute on function public.new_code(uuid) to authenticated;
grant execute on function public.group_access(text) to authenticated;
grant execute on function public.my_removals() to authenticated;
