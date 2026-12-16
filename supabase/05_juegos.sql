-- =========================================================
--  Amigo Navideño · v5: juegos para la reunión (Rifa y Trivia)
--  Ejecutar DESPUÉS de 04_editar_evento.sql (se puede ejecutar varias veces).
-- =========================================================

-- ---------------------------------------------------------
--  RIFA: cada persona escoge un número; el organizador sortea
--  entre los números tomados.
-- ---------------------------------------------------------
create table if not exists public.raffles (
  id            uuid primary key default gen_random_uuid(),
  group_id      uuid not null references public.groups(id) on delete cascade,
  prize         text not null check (char_length(prize) between 1 and 80),
  max_number    int  not null check (max_number between 10 and 500),
  per_person    int  not null default 1 check (per_person between 1 and 10),
  status        text not null default 'open' check (status in ('open', 'done')),
  winner_number int,
  winner_name   text,
  drawn_at      timestamptz,
  created_at    timestamptz not null default now()
);
create index if not exists raffles_group_idx on public.raffles (group_id);

-- user_id vacío = invitado sin cuenta (lo anota el organizador)
create table if not exists public.raffle_tickets (
  raffle_id  uuid not null references public.raffles(id) on delete cascade,
  number     int  not null,
  user_id    uuid references auth.users(id) on delete cascade,
  name       text not null check (char_length(name) between 1 and 60),
  created_at timestamptz not null default now(),
  primary key (raffle_id, number)
);

alter table public.raffles        enable row level security;
alter table public.raffle_tickets enable row level security;
revoke all on public.raffles, public.raffle_tickets from anon, authenticated;
grant select on public.raffles, public.raffle_tickets to authenticated;

drop policy if exists "miembros ven rifas" on public.raffles;
create policy "miembros ven rifas" on public.raffles
  for select to authenticated using (public.is_member(group_id));

drop policy if exists "miembros ven boletas" on public.raffle_tickets;
create policy "miembros ven boletas" on public.raffle_tickets
  for select to authenticated using (
    exists (select 1 from raffles r where r.id = raffle_id and public.is_member(r.group_id)));

create or replace function public.create_raffle(p_group uuid, p_prize text, p_max int, p_per int default 1)
returns uuid language plpgsql security definer set search_path = public as $$
declare r uuid;
begin
  if not exists (select 1 from groups where id = p_group and owner_id = auth.uid()) then
    raise exception 'Solo el organizador puede crear rifas';
  end if;
  if p_max is null or p_max < 10 or p_max > 500 then raise exception 'Los números deben ir de 10 a 500'; end if;
  if p_per is null or p_per < 1 or p_per > 10 then raise exception 'Cada persona puede tener de 1 a 10 números'; end if;
  insert into raffles (group_id, prize, max_number, per_person)
  values (p_group, trim(p_prize), p_max, p_per) returning id into r;
  return r;
end $$;

-- Tomar un número. Si p_number es null se escoge uno libre al azar.
create or replace function public.pick_number(p_raffle uuid, p_number int default null)
returns int language plpgsql security definer set search_path = public as $$
declare r raffles; n int; mine int; my_name text;
begin
  select * into r from raffles where id = p_raffle for update;
  if not found or not public.is_member(r.group_id) then raise exception 'Rifa no encontrada'; end if;
  if r.status <> 'open' then raise exception 'Esta rifa ya se sorteó'; end if;
  select count(*) into mine from raffle_tickets where raffle_id = p_raffle and user_id = auth.uid();
  if mine >= r.per_person then
    raise exception 'Ya tienes % %', r.per_person, case when r.per_person = 1 then 'número' else 'números' end;
  end if;
  if p_number is null then
    select s into n from generate_series(1, r.max_number) s
     where not exists (select 1 from raffle_tickets t where t.raffle_id = p_raffle and t.number = s)
     order by random() limit 1;
    if n is null then raise exception 'Ya no quedan números libres'; end if;
  else
    n := p_number;
    if n < 1 or n > r.max_number then raise exception 'Ese número no existe en esta rifa'; end if;
    if exists (select 1 from raffle_tickets where raffle_id = p_raffle and number = n) then
      raise exception 'El número % ya lo tomó otra persona', n;
    end if;
  end if;
  select name into my_name from members where group_id = r.group_id and user_id = auth.uid();
  insert into raffle_tickets (raffle_id, number, user_id, name) values (p_raffle, n, auth.uid(), my_name);
  return n;
end $$;

-- El organizador anota un número para alguien sin cuenta (abuelos, invitados…)
create or replace function public.assign_guest_number(p_raffle uuid, p_number int, p_name text)
returns void language plpgsql security definer set search_path = public as $$
declare r raffles;
begin
  select * into r from raffles where id = p_raffle for update;
  if not found or not exists (select 1 from groups where id = r.group_id and owner_id = auth.uid()) then
    raise exception 'Solo el organizador puede anotar invitados';
  end if;
  if r.status <> 'open' then raise exception 'Esta rifa ya se sorteó'; end if;
  if p_number < 1 or p_number > r.max_number then raise exception 'Ese número no existe en esta rifa'; end if;
  if char_length(trim(coalesce(p_name, ''))) = 0 then raise exception 'Escribe el nombre'; end if;
  if exists (select 1 from raffle_tickets where raffle_id = p_raffle and number = p_number) then
    raise exception 'El número % ya está tomado', p_number;
  end if;
  insert into raffle_tickets (raffle_id, number, user_id, name) values (p_raffle, p_number, null, left(trim(p_name), 60));
end $$;

-- Soltar un número (el tuyo, o cualquiera si eres el organizador)
create or replace function public.release_number(p_raffle uuid, p_number int)
returns void language plpgsql security definer set search_path = public as $$
declare r raffles; is_org boolean;
begin
  select * into r from raffles where id = p_raffle;
  if not found or not public.is_member(r.group_id) then raise exception 'Rifa no encontrada'; end if;
  if r.status <> 'open' then raise exception 'Esta rifa ya se sorteó'; end if;
  is_org := exists (select 1 from groups where id = r.group_id and owner_id = auth.uid());
  delete from raffle_tickets
   where raffle_id = p_raffle and number = p_number and (is_org or user_id = auth.uid());
  if not found then raise exception 'Solo puedes soltar tus propios números'; end if;
end $$;

-- Sortear: gana un número tomado, al azar
create or replace function public.draw_raffle(p_raffle uuid)
returns int language plpgsql security definer set search_path = public as $$
declare r raffles; t raffle_tickets;
begin
  select * into r from raffles where id = p_raffle for update;
  if not found or not exists (select 1 from groups where id = r.group_id and owner_id = auth.uid()) then
    raise exception 'Solo el organizador puede sortear';
  end if;
  if r.status <> 'open' then raise exception 'Esta rifa ya se sorteó'; end if;
  select * into t from raffle_tickets where raffle_id = p_raffle order by random() limit 1;
  if not found then raise exception 'Nadie ha escogido número todavía'; end if;
  update raffles set status = 'done', winner_number = t.number, winner_name = t.name, drawn_at = now()
   where id = p_raffle;
  return t.number;
end $$;

-- Volver a abrir (para sortear otra vez con los mismos números)
create or replace function public.reopen_raffle(p_raffle uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  update raffles set status = 'open', winner_number = null, winner_name = null, drawn_at = null
   where id = p_raffle and exists (select 1 from groups g where g.id = group_id and g.owner_id = auth.uid());
  if not found then raise exception 'Solo el organizador puede hacer esto'; end if;
end $$;

create or replace function public.delete_raffle(p_raffle uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  delete from raffles r
   where r.id = p_raffle and exists (select 1 from groups g where g.id = r.group_id and g.owner_id = auth.uid());
  if not found then raise exception 'Solo el organizador puede eliminar la rifa'; end if;
end $$;

-- ---------------------------------------------------------
--  TRIVIA en vivo: el organizador presenta las preguntas,
--  todos responden desde su celular y se suman puntos.
--  Las respuestas correctas NO se pueden leer directamente.
-- ---------------------------------------------------------
create table if not exists public.trivias (
  id          uuid primary key default gen_random_uuid(),
  group_id    uuid not null references public.groups(id) on delete cascade,
  title       text not null check (char_length(title) between 1 and 80),
  seconds     int  not null default 20 check (seconds between 5 and 120),
  status      text not null default 'lobby' check (status in ('lobby', 'question', 'reveal', 'finished')),
  current     int  not null default -1,
  started_at  timestamptz,
  created_at  timestamptz not null default now()
);
create index if not exists trivias_group_idx on public.trivias (group_id);

create table if not exists public.trivia_questions (
  trivia_id uuid not null references public.trivias(id) on delete cascade,
  idx       int  not null,
  question  text not null check (char_length(question) between 1 and 200),
  options   text[] not null check (array_length(options, 1) between 2 and 4),
  correct   int  not null,
  primary key (trivia_id, idx)
);

create table if not exists public.trivia_answers (
  trivia_id   uuid not null references public.trivias(id) on delete cascade,
  idx         int  not null,
  user_id     uuid not null references auth.users(id) on delete cascade,
  choice      int  not null,
  points      int  not null default 0,
  answered_at timestamptz not null default now(),
  primary key (trivia_id, idx, user_id)
);

alter table public.trivias          enable row level security;
alter table public.trivia_questions enable row level security;
alter table public.trivia_answers   enable row level security;
revoke all on public.trivias, public.trivia_questions, public.trivia_answers from anon, authenticated;
grant select on public.trivias to authenticated;

drop policy if exists "miembros ven trivias" on public.trivias;
create policy "miembros ven trivias" on public.trivias
  for select to authenticated using (public.is_member(group_id));

create or replace function public.is_trivia_owner(p_trivia uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from trivias t join groups g on g.id = t.group_id
                 where t.id = p_trivia and g.owner_id = auth.uid());
$$;

-- p_questions: [{"q":"…","options":["a","b","c","d"],"correct":0}, …]
create or replace function public.create_trivia(p_group uuid, p_title text, p_seconds int, p_questions jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare t uuid; q jsonb; i int := 0; opts text[];
begin
  if not exists (select 1 from groups where id = p_group and owner_id = auth.uid()) then
    raise exception 'Solo el organizador puede crear trivias';
  end if;
  if jsonb_typeof(p_questions) <> 'array' or jsonb_array_length(p_questions) = 0 then
    raise exception 'Agrega al menos una pregunta';
  end if;
  if jsonb_array_length(p_questions) > 50 then raise exception 'Máximo 50 preguntas'; end if;
  insert into trivias (group_id, title, seconds) values (p_group, trim(p_title), coalesce(p_seconds, 20))
  returning id into t;
  for q in select * from jsonb_array_elements(p_questions) loop
    select array_agg(trim(x)) into opts from jsonb_array_elements_text(q->'options') x where trim(x) <> '';
    if coalesce(array_length(opts, 1), 0) < 2 then raise exception 'Cada pregunta necesita al menos 2 opciones'; end if;
    if (q->>'correct')::int not between 0 and array_length(opts, 1) - 1 then
      raise exception 'Falta marcar la respuesta correcta';
    end if;
    insert into trivia_questions (trivia_id, idx, question, options, correct)
    values (t, i, trim(q->>'q'), opts, (q->>'correct')::int);
    i := i + 1;
  end loop;
  return t;
end $$;

-- Estado completo para la pantalla (la respuesta correcta solo se ve al revelar)
create or replace function public.trivia_state(p_trivia uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare t trivias; q trivia_questions; total int; res jsonb; show boolean;
begin
  select * into t from trivias where id = p_trivia;
  if not found or not public.is_member(t.group_id) then raise exception 'Trivia no encontrada'; end if;
  select count(*) into total from trivia_questions where trivia_id = p_trivia;
  select * into q from trivia_questions where trivia_id = p_trivia and idx = t.current;
  show := t.status in ('reveal', 'finished');
  res := jsonb_build_object(
    'id', t.id, 'title', t.title, 'status', t.status, 'current', t.current, 'total', total,
    'seconds', t.seconds, 'started_at', t.started_at, 'now', now(),
    'is_owner', public.is_trivia_owner(p_trivia),
    'players', (select count(*) from members where group_id = t.group_id),
    'answered', (select count(*) from trivia_answers where trivia_id = p_trivia and idx = t.current),
    'my_choice', (select choice from trivia_answers where trivia_id = p_trivia and idx = t.current and user_id = auth.uid()),
    'my_points', (select points from trivia_answers where trivia_id = p_trivia and idx = t.current and user_id = auth.uid()),
    'scores', coalesce((
      select jsonb_agg(jsonb_build_object('name', m.name, 'avatar_url', m.avatar_url, 'me', m.user_id = auth.uid(),
                                          'points', coalesce(s.pts, 0), 'correct', coalesce(s.ok, 0))
                       order by coalesce(s.pts, 0) desc, m.name)
      from members m
      left join (select user_id, sum(points) pts, count(*) filter (where points > 0) ok
                   from trivia_answers where trivia_id = p_trivia group by user_id) s on s.user_id = m.user_id
      where m.group_id = t.group_id), '[]'::jsonb)
  );
  if q.trivia_id is not null and t.status in ('question', 'reveal') then
    res := res || jsonb_build_object('question', q.question, 'options', to_jsonb(q.options),
      'correct', case when show then q.correct end,
      'counts', case when show then (
        select jsonb_agg(coalesce((select count(*) from trivia_answers a
                                   where a.trivia_id = p_trivia and a.idx = q.idx and a.choice = o - 1), 0) order by o)
        from generate_series(1, array_length(q.options, 1)) o) end);
  end if;
  return res;
end $$;

-- Responder: más rápido = más puntos (500 por acertar + hasta 500 por velocidad)
create or replace function public.answer_trivia(p_trivia uuid, p_choice int)
returns void language plpgsql security definer set search_path = public as $$
declare t trivias; q trivia_questions; elapsed numeric; pts int := 0;
begin
  select * into t from trivias where id = p_trivia;
  if not found or not public.is_member(t.group_id) then raise exception 'Trivia no encontrada'; end if;
  if t.status <> 'question' then raise exception 'Esta pregunta ya cerró'; end if;
  elapsed := extract(epoch from now() - t.started_at);
  if elapsed > t.seconds + 1.5 then raise exception '¡Se acabó el tiempo!'; end if;
  select * into q from trivia_questions where trivia_id = p_trivia and idx = t.current;
  if p_choice < 0 or p_choice >= array_length(q.options, 1) then raise exception 'Opción no válida'; end if;
  if p_choice = q.correct then
    pts := 500 + greatest(0, round(500 * (1 - least(elapsed, t.seconds) / t.seconds)))::int;
  end if;
  insert into trivia_answers (trivia_id, idx, user_id, choice, points)
  values (p_trivia, t.current, auth.uid(), p_choice, pts)
  on conflict do nothing;
  if not found then raise exception 'Ya respondiste esta pregunta'; end if;
end $$;

-- Controles del organizador: next (siguiente pregunta), reveal (mostrar respuesta), restart
create or replace function public.trivia_control(p_trivia uuid, p_action text)
returns void language plpgsql security definer set search_path = public as $$
declare t trivias; total int;
begin
  if not public.is_trivia_owner(p_trivia) then raise exception 'Solo el organizador controla la trivia'; end if;
  select * into t from trivias where id = p_trivia for update;
  select count(*) into total from trivia_questions where trivia_id = p_trivia;
  if p_action = 'next' then
    if t.current + 1 >= total then
      update trivias set status = 'finished' where id = p_trivia;
    else
      update trivias set status = 'question', current = t.current + 1, started_at = now() where id = p_trivia;
    end if;
  elsif p_action = 'reveal' then
    if t.status = 'question' then update trivias set status = 'reveal' where id = p_trivia; end if;
  elsif p_action = 'restart' then
    delete from trivia_answers where trivia_id = p_trivia;
    update trivias set status = 'lobby', current = -1, started_at = null where id = p_trivia;
  else
    raise exception 'Acción no válida';
  end if;
end $$;

create or replace function public.delete_trivia(p_trivia uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_trivia_owner(p_trivia) then raise exception 'Solo el organizador puede eliminar la trivia'; end if;
  delete from trivias where id = p_trivia;
end $$;

-- ---------- Permisos ----------
do $$
declare f text;
begin
  foreach f in array array[
    'create_raffle(uuid,text,int,int)', 'pick_number(uuid,int)', 'assign_guest_number(uuid,int,text)',
    'release_number(uuid,int)', 'draw_raffle(uuid)', 'reopen_raffle(uuid)', 'delete_raffle(uuid)',
    'is_trivia_owner(uuid)', 'create_trivia(uuid,text,int,jsonb)', 'trivia_state(uuid)',
    'answer_trivia(uuid,int)', 'trivia_control(uuid,text)', 'delete_trivia(uuid)'
  ] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

notify pgrst, 'reload schema';
