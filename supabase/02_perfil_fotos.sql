-- =========================================================
--  Amigo Navideño · v2: foto de perfil
--  Ejecutar DESPUÉS de schema.sql (se puede ejecutar varias veces).
-- =========================================================

-- Foto de cada participante (copia de la foto de su perfil)
alter table public.members add column if not exists avatar_url text
  check (avatar_url is null or char_length(avatar_url) <= 500);
grant update (name, wishlist, avatar_url) on public.members to authenticated;

-- Foto guardada en el perfil del usuario que llama
create or replace function public.my_avatar()
returns text language sql stable security definer set search_path = public as $$
  select raw_user_meta_data->>'avatar_url' from auth.users where id = auth.uid();
$$;
revoke execute on function public.my_avatar() from public, anon, authenticated;

-- Crear / unirse ahora copian también la foto
create or replace function public.create_group(p_name text, p_my_name text, p_budget text default null, p_date date default null)
returns text language plpgsql security definer set search_path = public as $$
declare g uuid; c text;
begin
  if auth.uid() is null then raise exception 'Debes iniciar sesión'; end if;
  c := gen_code();
  insert into groups (name, code, owner_id, budget, event_date)
  values (trim(p_name), c, auth.uid(), nullif(trim(p_budget), ''), p_date)
  returning id into g;
  insert into members (group_id, user_id, name, avatar_url) values (g, auth.uid(), trim(p_my_name), my_avatar());
  return c;
end $$;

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
  insert into members (group_id, user_id, name, avatar_url) values (g.id, auth.uid(), trim(p_my_name), my_avatar());
  return g.code;
end $$;

-- my_match ahora devuelve también la foto
drop function if exists public.my_match(uuid);
create function public.my_match(p_group uuid)
returns table (name text, wishlist text, avatar_url text) language sql stable security definer set search_path = public as $$
  select m.name, m.wishlist, m.avatar_url
  from assignments a
  join members m on m.group_id = a.group_id and m.user_id = a.receiver_id
  where a.group_id = p_group and a.giver_id = auth.uid();
$$;
revoke execute on function public.my_match(uuid) from public, anon;
grant execute on function public.my_match(uuid) to authenticated;

-- Almacenamiento de fotos: carpeta propia por usuario, lectura pública
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('amigo-avatars', 'amigo-avatars', true, 1048576, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

drop policy if exists "amigo avatars leer propio" on storage.objects;
create policy "amigo avatars leer propio" on storage.objects for select to authenticated
  using (bucket_id = 'amigo-avatars' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "amigo avatars subir propio" on storage.objects;
create policy "amigo avatars subir propio" on storage.objects for insert to authenticated
  with check (bucket_id = 'amigo-avatars' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "amigo avatars cambiar propio" on storage.objects;
create policy "amigo avatars cambiar propio" on storage.objects for update to authenticated
  using (bucket_id = 'amigo-avatars' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'amigo-avatars' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "amigo avatars borrar propio" on storage.objects;
create policy "amigo avatars borrar propio" on storage.objects for delete to authenticated
  using (bucket_id = 'amigo-avatars' and (storage.foldername(name))[1] = auth.uid()::text);
