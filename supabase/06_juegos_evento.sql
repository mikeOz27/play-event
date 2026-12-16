-- =========================================================
--  PlayEvent · v6: juegos por evento (Bingo, ¿Quién es más probable?,
--  Ruleta de retos y Concursos) + edición de Rifa y Trivia.
--  Ejecutar DESPUÉS de 05_juegos.sql (se puede ejecutar varias veces).
--  Todo cuelga del evento: si se elimina el evento, se elimina todo.
-- =========================================================

-- ---------- Juegos asignados a cada evento ----------
alter table public.groups add column if not exists games text[] not null
  default array['rifa', 'trivia', 'bingo', 'votos', 'ruleta', 'concurso'];
alter table public.groups drop constraint if exists groups_games_check;
alter table public.groups add constraint groups_games_check check (
  cardinality(games) >= 1 and games <@ array['rifa', 'trivia', 'bingo', 'votos', 'ruleta', 'concurso']);

create or replace function public.set_group_games(p_group uuid, p_games text[])
returns void language plpgsql security definer set search_path = public as $$
declare clean text[];
begin
  if not exists (select 1 from groups where id = p_group and owner_id = auth.uid()) then
    raise exception 'Solo el organizador puede asignar juegos';
  end if;
  select array_agg(distinct x) into clean from unnest(p_games) x;
  if coalesce(cardinality(clean), 0) = 0 then raise exception 'Escoge al menos un juego'; end if;
  if not clean <@ array['rifa', 'trivia', 'bingo', 'votos', 'ruleta', 'concurso'] then
    raise exception 'Juego no válido';
  end if;
  update groups set games = clean where id = p_group;
end $$;

-- Ayudas para las reglas de fotos (convierten texto a uuid sin fallar)
create or replace function public.is_member_text(g text)
returns boolean language plpgsql stable security definer set search_path = public as $$
begin
  return public.is_member(g::uuid);
exception when others then return false;
end $$;

create or replace function public.is_owner_text(g text)
returns boolean language plpgsql stable security definer set search_path = public as $$
begin
  return exists (select 1 from groups where id = g::uuid and owner_id = auth.uid());
exception when others then return false;
end $$;

create or replace function public.is_group_owner(g uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from groups where id = g and owner_id = auth.uid());
$$;

-- ---------- RIFA: editar ----------
create or replace function public.update_raffle(p_raffle uuid, p_prize text, p_max int, p_per int)
returns void language plpgsql security definer set search_path = public as $$
declare r raffles;
begin
  select * into r from raffles where id = p_raffle for update;
  if not found or not public.is_group_owner(r.group_id) then raise exception 'Solo el organizador puede editar la rifa'; end if;
  if r.status <> 'open' then raise exception 'La rifa ya se sorteó: usa "Volver a sortear" para editarla'; end if;
  if p_max is null or p_max < 10 or p_max > 500 then raise exception 'Los números deben ir de 10 a 500'; end if;
  if p_per is null or p_per < 1 or p_per > 10 then raise exception 'Cada persona puede tener de 1 a 10 números'; end if;
  if exists (select 1 from raffle_tickets where raffle_id = p_raffle and number > p_max) then
    raise exception 'Ya hay números tomados mayores que %', p_max;
  end if;
  update raffles set prize = trim(p_prize), max_number = p_max, per_person = p_per where id = p_raffle;
end $$;

-- ---------- TRIVIA: editar preguntas (antes de empezar) ----------
create or replace function public.trivia_update(p_trivia uuid, p_title text, p_seconds int)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_trivia_owner(p_trivia) then raise exception 'Solo el organizador puede editar la trivia'; end if;
  if p_seconds < 5 or p_seconds > 120 then raise exception 'El tiempo debe ser de 5 a 120 segundos'; end if;
  update trivias set title = trim(p_title), seconds = p_seconds where id = p_trivia;
end $$;

create or replace function public.trivia_questions_admin(p_trivia uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_trivia_owner(p_trivia) then raise exception 'Solo el organizador puede ver las respuestas'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('idx', idx, 'q', question, 'options', to_jsonb(options), 'correct', correct) order by idx)
                   from trivia_questions where trivia_id = p_trivia), '[]'::jsonb);
end $$;

create or replace function public.trivia_remove_question(p_trivia uuid, p_idx int)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_trivia_owner(p_trivia) then raise exception 'Solo el organizador puede editar la trivia'; end if;
  if (select status from trivias where id = p_trivia) <> 'lobby' then
    raise exception 'Para editar las preguntas, primero reinicia la trivia ("Jugar de nuevo")';
  end if;
  if (select count(*) from trivia_questions where trivia_id = p_trivia) <= 1 then
    raise exception 'La trivia debe tener al menos una pregunta';
  end if;
  delete from trivia_questions where trivia_id = p_trivia and idx = p_idx;
  update trivia_questions set idx = idx + 10000 where trivia_id = p_trivia and idx > p_idx;
  update trivia_questions set idx = idx - 10001 where trivia_id = p_trivia and idx > 10000;
end $$;

create or replace function public.trivia_add_questions(p_trivia uuid, p_questions jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare q jsonb; i int; opts text[];
begin
  if not public.is_trivia_owner(p_trivia) then raise exception 'Solo el organizador puede editar la trivia'; end if;
  if (select status from trivias where id = p_trivia) <> 'lobby' then
    raise exception 'Para editar las preguntas, primero reinicia la trivia ("Jugar de nuevo")';
  end if;
  select coalesce(max(idx) + 1, 0) into i from trivia_questions where trivia_id = p_trivia;
  if i + jsonb_array_length(p_questions) > 50 then raise exception 'Máximo 50 preguntas por trivia'; end if;
  for q in select * from jsonb_array_elements(p_questions) loop
    select array_agg(trim(x)) into opts from jsonb_array_elements_text(q->'options') x where trim(x) <> '';
    if coalesce(array_length(opts, 1), 0) < 2 then raise exception 'Cada pregunta necesita al menos 2 opciones'; end if;
    if (q->>'correct')::int not between 0 and array_length(opts, 1) - 1 then raise exception 'Falta marcar la respuesta correcta'; end if;
    insert into trivia_questions (trivia_id, idx, question, options, correct)
    values (p_trivia, i, trim(q->>'q'), opts, (q->>'correct')::int);
    i := i + 1;
  end loop;
end $$;

-- ---------------------------------------------------------
--  BINGO: cartón de 5×5 (centro libre). Con palabras o con números 1-75.
-- ---------------------------------------------------------
create table if not exists public.bingo_games (
  id          uuid primary key default gen_random_uuid(),
  group_id    uuid not null references public.groups(id) on delete cascade,
  title       text not null check (char_length(title) between 1 and 80),
  mode        text not null default 'words' check (mode in ('words', 'numbers')),
  words       text[] not null default '{}',
  rule        text not null default 'line' check (rule in ('line', 'full')),
  status      text not null default 'lobby' check (status in ('lobby', 'playing', 'finished')),
  drawn       int[] not null default '{}',
  winner_id   uuid,
  winner_name text,
  created_at  timestamptz not null default now()
);
create index if not exists bingo_games_group_idx on public.bingo_games (group_id);

create table if not exists public.bingo_cards (
  game_id uuid not null references public.bingo_games(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  cells   int[] not null,
  primary key (game_id, user_id)
);

alter table public.bingo_games enable row level security;
alter table public.bingo_cards enable row level security;
revoke all on public.bingo_games, public.bingo_cards from anon, authenticated;
grant select on public.bingo_games to authenticated;
drop policy if exists "miembros ven bingos" on public.bingo_games;
create policy "miembros ven bingos" on public.bingo_games
  for select to authenticated using (public.is_member(group_id));

create or replace function public.bingo_pool(b bingo_games)
returns int language sql immutable as $$
  select case when b.mode = 'numbers' then 75 else coalesce(array_length(b.words, 1), 0) end;
$$;

create or replace function public.bingo_clean_words(p_words text[])
returns text[] language sql immutable as $$
  select coalesce(array_agg(w order by pos), '{}') from (
    select left(trim(x), 30) w, min(o) pos
    from unnest(p_words) with ordinality as t(x, o)
    where trim(x) <> '' group by left(trim(x), 30)) s;
$$;

create or replace function public.create_bingo(p_group uuid, p_title text, p_mode text, p_words text[], p_rule text)
returns uuid language plpgsql security definer set search_path = public as $$
declare b uuid; w text[] := public.bingo_clean_words(coalesce(p_words, '{}'));
begin
  if not public.is_group_owner(p_group) then raise exception 'Solo el organizador puede crear bingos'; end if;
  if p_mode = 'words' and coalesce(array_length(w, 1), 0) < 24 then
    raise exception 'El bingo de palabras necesita al menos 24 palabras distintas';
  end if;
  if coalesce(array_length(w, 1), 0) > 100 then raise exception 'Máximo 100 palabras'; end if;
  insert into bingo_games (group_id, title, mode, words, rule)
  values (p_group, trim(p_title), p_mode, w, p_rule) returning id into b;
  return b;
end $$;

create or replace function public.update_bingo(p_game uuid, p_title text, p_mode text, p_words text[], p_rule text)
returns void language plpgsql security definer set search_path = public as $$
declare g bingo_games; w text[] := public.bingo_clean_words(coalesce(p_words, '{}'));
begin
  select * into g from bingo_games where id = p_game for update;
  if not found or not public.is_group_owner(g.group_id) then raise exception 'Solo el organizador puede editar el bingo'; end if;
  if g.status = 'playing' then raise exception 'No se puede editar mientras se juega. Reinícialo primero.'; end if;
  if p_mode = 'words' and coalesce(array_length(w, 1), 0) < 24 then
    raise exception 'El bingo de palabras necesita al menos 24 palabras distintas';
  end if;
  if coalesce(array_length(w, 1), 0) > 100 then raise exception 'Máximo 100 palabras'; end if;
  update bingo_games set title = trim(p_title), mode = p_mode, words = w, rule = p_rule,
    status = 'lobby', drawn = '{}', winner_id = null, winner_name = null where id = p_game;
  delete from bingo_cards where game_id = p_game;   -- cartones nuevos con las palabras nuevas
end $$;

-- Estado del bingo + mi cartón (se crea la primera vez que entro)
create or replace function public.bingo_state(p_game uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare g bingo_games; pool int; c int[]; pick int[];
begin
  select * into g from bingo_games where id = p_game;
  if not found or not public.is_member(g.group_id) then raise exception 'Bingo no encontrado'; end if;
  pool := public.bingo_pool(g);
  select cells into c from bingo_cards where game_id = p_game and user_id = auth.uid();
  if c is null and pool >= 24 then
    select array_agg(x) into pick from (select x from generate_series(1, pool) x order by random() limit 24) s;
    c := pick[1:12] || array[0] || pick[13:24];
    insert into bingo_cards (game_id, user_id, cells) values (p_game, auth.uid(), c)
    on conflict do nothing;
    select cells into c from bingo_cards where game_id = p_game and user_id = auth.uid();
  end if;
  return jsonb_build_object(
    'id', g.id, 'title', g.title, 'mode', g.mode, 'words', to_jsonb(g.words), 'rule', g.rule,
    'status', g.status, 'drawn', to_jsonb(g.drawn), 'pool', pool,
    'winner_name', g.winner_name, 'winner_me', g.winner_id = auth.uid(),
    'is_owner', public.is_group_owner(g.group_id),
    'players', (select count(*) from bingo_cards where game_id = p_game),
    'card', to_jsonb(c));
end $$;

create or replace function public.bingo_draw(p_game uuid)
returns int language plpgsql security definer set search_path = public as $$
declare g bingo_games; n int;
begin
  select * into g from bingo_games where id = p_game for update;
  if not found or not public.is_group_owner(g.group_id) then raise exception 'Solo el organizador saca las balotas'; end if;
  if g.status = 'finished' then raise exception 'El bingo ya tiene ganador'; end if;
  select x into n from generate_series(1, public.bingo_pool(g)) x
   where not (x = any(g.drawn)) order by random() limit 1;
  if n is null then raise exception 'Ya salieron todas las balotas'; end if;
  update bingo_games set drawn = drawn || n, status = 'playing' where id = p_game;
  return n;
end $$;

-- ¡BINGO! El servidor revisa el cartón con las balotas que salieron
create or replace function public.bingo_claim(p_game uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare g bingo_games; c int[]; ok boolean[] := '{}'; i int; r int; win boolean := false; my_name text;
begin
  select * into g from bingo_games where id = p_game for update;
  if not found or not public.is_member(g.group_id) then raise exception 'Bingo no encontrado'; end if;
  if g.status = 'finished' then raise exception '¡Ya hubo ganador: %!', g.winner_name; end if;
  if g.status <> 'playing' then raise exception 'El bingo aún no empieza'; end if;
  select cells into c from bingo_cards where game_id = p_game and user_id = auth.uid();
  if c is null then raise exception 'No tienes cartón'; end if;
  for i in 1..25 loop ok := ok || (c[i] = 0 or c[i] = any(g.drawn)); end loop;
  if g.rule = 'full' then
    win := not (false = any(ok));
  else
    for r in 0..4 loop
      if ok[r*5+1] and ok[r*5+2] and ok[r*5+3] and ok[r*5+4] and ok[r*5+5] then win := true; end if;
      if ok[r+1] and ok[r+6] and ok[r+11] and ok[r+16] and ok[r+21] then win := true; end if;
    end loop;
    if ok[1] and ok[7] and ok[13] and ok[19] and ok[25] then win := true; end if;
    if ok[5] and ok[9] and ok[13] and ok[17] and ok[21] then win := true; end if;
  end if;
  if win then
    select name into my_name from members where group_id = g.group_id and user_id = auth.uid();
    update bingo_games set status = 'finished', winner_id = auth.uid(), winner_name = my_name where id = p_game;
  end if;
  return win;
end $$;

create or replace function public.bingo_restart(p_game uuid)
returns void language plpgsql security definer set search_path = public as $$
declare g bingo_games;
begin
  select * into g from bingo_games where id = p_game;
  if not found or not public.is_group_owner(g.group_id) then raise exception 'Solo el organizador puede reiniciar'; end if;
  update bingo_games set status = 'lobby', drawn = '{}', winner_id = null, winner_name = null where id = p_game;
  delete from bingo_cards where game_id = p_game;
end $$;

create or replace function public.delete_bingo(p_game uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  delete from bingo_games b where b.id = p_game and public.is_group_owner(b.group_id);
  if not found then raise exception 'Solo el organizador puede eliminarlo'; end if;
end $$;

-- ---------------------------------------------------------
--  ¿QUIÉN ES MÁS PROBABLE…? Votación secreta por frase
-- ---------------------------------------------------------
create table if not exists public.vote_games (
  id         uuid primary key default gen_random_uuid(),
  group_id   uuid not null references public.groups(id) on delete cascade,
  title      text not null check (char_length(title) between 1 and 80),
  prompts    text[] not null,
  status     text not null default 'lobby' check (status in ('lobby', 'voting', 'reveal', 'finished')),
  current    int not null default -1,
  created_at timestamptz not null default now()
);
create index if not exists vote_games_group_idx on public.vote_games (group_id);

create table if not exists public.vote_ballots (
  game_id   uuid not null references public.vote_games(id) on delete cascade,
  idx       int  not null,
  voter_id  uuid not null references auth.users(id) on delete cascade,
  target_id uuid not null,
  primary key (game_id, idx, voter_id)
);

alter table public.vote_games   enable row level security;
alter table public.vote_ballots enable row level security;
revoke all on public.vote_games, public.vote_ballots from anon, authenticated;
grant select on public.vote_games to authenticated;
drop policy if exists "miembros ven votaciones" on public.vote_games;
create policy "miembros ven votaciones" on public.vote_games
  for select to authenticated using (public.is_member(group_id));

create or replace function public.clean_lines(p text[], maxlen int)
returns text[] language sql immutable as $$
  select coalesce(array_agg(left(trim(x), maxlen) order by o), '{}')
  from unnest(p) with ordinality as t(x, o) where trim(x) <> '';
$$;

create or replace function public.create_vote_game(p_group uuid, p_title text, p_prompts text[])
returns uuid language plpgsql security definer set search_path = public as $$
declare v uuid; p text[] := public.clean_lines(coalesce(p_prompts, '{}'), 150);
begin
  if not public.is_group_owner(p_group) then raise exception 'Solo el organizador puede crear votaciones'; end if;
  if coalesce(array_length(p, 1), 0) = 0 then raise exception 'Agrega al menos una frase'; end if;
  if array_length(p, 1) > 60 then raise exception 'Máximo 60 frases'; end if;
  insert into vote_games (group_id, title, prompts) values (p_group, trim(p_title), p) returning id into v;
  return v;
end $$;

create or replace function public.update_vote_game(p_game uuid, p_title text, p_prompts text[])
returns void language plpgsql security definer set search_path = public as $$
declare g vote_games; p text[] := public.clean_lines(coalesce(p_prompts, '{}'), 150);
begin
  select * into g from vote_games where id = p_game;
  if not found or not public.is_group_owner(g.group_id) then raise exception 'Solo el organizador puede editar'; end if;
  if g.status in ('voting', 'reveal') then raise exception 'No se puede editar mientras se juega. Reinícialo primero.'; end if;
  if coalesce(array_length(p, 1), 0) = 0 then raise exception 'Agrega al menos una frase'; end if;
  if array_length(p, 1) > 60 then raise exception 'Máximo 60 frases'; end if;
  delete from vote_ballots where game_id = p_game;
  update vote_games set title = trim(p_title), prompts = p, status = 'lobby', current = -1 where id = p_game;
end $$;

create or replace function public.vote_state(p_game uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare g vote_games; res jsonb;
begin
  select * into g from vote_games where id = p_game;
  if not found or not public.is_member(g.group_id) then raise exception 'Votación no encontrada'; end if;
  res := jsonb_build_object(
    'id', g.id, 'title', g.title, 'status', g.status, 'current', g.current,
    'total', array_length(g.prompts, 1), 'is_owner', public.is_group_owner(g.group_id),
    'players', (select count(*) from members where group_id = g.group_id),
    'voted', (select count(*) from vote_ballots where game_id = p_game and idx = g.current),
    'my_vote', (select target_id from vote_ballots where game_id = p_game and idx = g.current and voter_id = auth.uid()),
    'members', (select jsonb_agg(jsonb_build_object('id', user_id, 'name', name, 'avatar_url', avatar_url) order by name)
                from members where group_id = g.group_id));
  if g.status in ('voting', 'reveal') then
    res := res || jsonb_build_object('prompt', g.prompts[g.current + 1]);
  end if;
  if g.status = 'reveal' then
    res := res || jsonb_build_object('results', coalesce((
      select jsonb_agg(jsonb_build_object('name', m.name, 'avatar_url', m.avatar_url, 'votes', v.n) order by v.n desc, m.name)
      from (select target_id, count(*) n from vote_ballots where game_id = p_game and idx = g.current group by target_id) v
      join members m on m.group_id = g.group_id and m.user_id = v.target_id), '[]'::jsonb));
  end if;
  return res;
end $$;

create or replace function public.vote_cast(p_game uuid, p_target uuid)
returns void language plpgsql security definer set search_path = public as $$
declare g vote_games;
begin
  select * into g from vote_games where id = p_game;
  if not found or not public.is_member(g.group_id) then raise exception 'Votación no encontrada'; end if;
  if g.status <> 'voting' then raise exception 'La votación de esta frase ya cerró'; end if;
  if not exists (select 1 from members where group_id = g.group_id and user_id = p_target) then
    raise exception 'Esa persona no está en el evento';
  end if;
  insert into vote_ballots (game_id, idx, voter_id, target_id) values (p_game, g.current, auth.uid(), p_target)
  on conflict (game_id, idx, voter_id) do update set target_id = excluded.target_id;
end $$;

create or replace function public.vote_control(p_game uuid, p_action text)
returns void language plpgsql security definer set search_path = public as $$
declare g vote_games;
begin
  select * into g from vote_games where id = p_game for update;
  if not found or not public.is_group_owner(g.group_id) then raise exception 'Solo el organizador controla la votación'; end if;
  if p_action = 'next' then
    if g.current + 1 >= array_length(g.prompts, 1) then
      update vote_games set status = 'finished' where id = p_game;
    else
      update vote_games set status = 'voting', current = g.current + 1 where id = p_game;
    end if;
  elsif p_action = 'reveal' then
    if g.status = 'voting' then update vote_games set status = 'reveal' where id = p_game; end if;
  elsif p_action = 'restart' then
    delete from vote_ballots where game_id = p_game;
    update vote_games set status = 'lobby', current = -1 where id = p_game;
  else
    raise exception 'Acción no válida';
  end if;
end $$;

create or replace function public.delete_vote_game(p_game uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  delete from vote_games v where v.id = p_game and public.is_group_owner(v.group_id);
  if not found then raise exception 'Solo el organizador puede eliminarla'; end if;
end $$;

-- ---------------------------------------------------------
--  RULETA DE RETOS: cae en alguien del evento con un reto
-- ---------------------------------------------------------
create table if not exists public.roulette_games (
  id          uuid primary key default gen_random_uuid(),
  group_id    uuid not null references public.groups(id) on delete cascade,
  title       text not null check (char_length(title) between 1 and 80),
  challenges  text[] not null,
  spins       int not null default 0,
  target_id   uuid,
  target_name text,
  challenge   text,
  spun_at     timestamptz,
  created_at  timestamptz not null default now()
);
create index if not exists roulette_games_group_idx on public.roulette_games (group_id);
alter table public.roulette_games enable row level security;
revoke all on public.roulette_games from anon, authenticated;
grant select on public.roulette_games to authenticated;
drop policy if exists "miembros ven ruletas" on public.roulette_games;
create policy "miembros ven ruletas" on public.roulette_games
  for select to authenticated using (public.is_member(group_id));

create or replace function public.create_roulette(p_group uuid, p_title text, p_challenges text[])
returns uuid language plpgsql security definer set search_path = public as $$
declare r uuid; c text[] := public.clean_lines(coalesce(p_challenges, '{}'), 150);
begin
  if not public.is_group_owner(p_group) then raise exception 'Solo el organizador puede crear ruletas'; end if;
  if coalesce(array_length(c, 1), 0) = 0 then raise exception 'Agrega al menos un reto'; end if;
  if array_length(c, 1) > 80 then raise exception 'Máximo 80 retos'; end if;
  insert into roulette_games (group_id, title, challenges) values (p_group, trim(p_title), c) returning id into r;
  return r;
end $$;

create or replace function public.update_roulette(p_game uuid, p_title text, p_challenges text[])
returns void language plpgsql security definer set search_path = public as $$
declare c text[] := public.clean_lines(coalesce(p_challenges, '{}'), 150);
begin
  if coalesce(array_length(c, 1), 0) = 0 then raise exception 'Agrega al menos un reto'; end if;
  if array_length(c, 1) > 80 then raise exception 'Máximo 80 retos'; end if;
  update roulette_games r set title = trim(p_title), challenges = c
   where r.id = p_game and public.is_group_owner(r.group_id);
  if not found then raise exception 'Solo el organizador puede editar la ruleta'; end if;
end $$;

create or replace function public.roulette_spin(p_game uuid)
returns void language plpgsql security definer set search_path = public as $$
declare g roulette_games; m members; ch text;
begin
  select * into g from roulette_games where id = p_game for update;
  if not found or not public.is_group_owner(g.group_id) then raise exception 'Solo el organizador gira la ruleta'; end if;
  select * into m from members where group_id = g.group_id
   order by (user_id = g.target_id), random() limit 1;          -- evita repetir a la misma persona
  select x into ch from unnest(g.challenges) x
   order by (x = g.challenge), random() limit 1;                -- y el mismo reto
  update roulette_games set spins = spins + 1, target_id = m.user_id, target_name = m.name,
    challenge = ch, spun_at = now() where id = p_game;
end $$;

create or replace function public.delete_roulette(p_game uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  delete from roulette_games r where r.id = p_game and public.is_group_owner(r.group_id);
  if not found then raise exception 'Solo el organizador puede eliminarla'; end if;
end $$;

-- ---------------------------------------------------------
--  CONCURSOS CON VOTACIÓN: cada quien sube su foto y todos votan
-- ---------------------------------------------------------
create table if not exists public.contests (
  id         uuid primary key default gen_random_uuid(),
  group_id   uuid not null references public.groups(id) on delete cascade,
  title      text not null check (char_length(title) between 1 and 80),
  status     text not null default 'open' check (status in ('open', 'voting', 'closed')),
  created_at timestamptz not null default now()
);
create index if not exists contests_group_idx on public.contests (group_id);

create table if not exists public.contest_entries (
  contest_id uuid not null references public.contests(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  name       text not null,
  photo_url  text not null check (char_length(photo_url) <= 500),
  created_at timestamptz not null default now(),
  primary key (contest_id, user_id)
);

create table if not exists public.contest_votes (
  contest_id uuid not null references public.contests(id) on delete cascade,
  voter_id   uuid not null references auth.users(id) on delete cascade,
  entry_user uuid not null,
  primary key (contest_id, voter_id)
);

alter table public.contests        enable row level security;
alter table public.contest_entries enable row level security;
alter table public.contest_votes   enable row level security;
revoke all on public.contests, public.contest_entries, public.contest_votes from anon, authenticated;
grant select on public.contests to authenticated;
drop policy if exists "miembros ven concursos" on public.contests;
create policy "miembros ven concursos" on public.contests
  for select to authenticated using (public.is_member(group_id));

create or replace function public.create_contest(p_group uuid, p_title text)
returns uuid language plpgsql security definer set search_path = public as $$
declare c uuid;
begin
  if not public.is_group_owner(p_group) then raise exception 'Solo el organizador puede crear concursos'; end if;
  insert into contests (group_id, title) values (p_group, trim(p_title)) returning id into c;
  return c;
end $$;

create or replace function public.update_contest(p_contest uuid, p_title text)
returns void language plpgsql security definer set search_path = public as $$
begin
  update contests c set title = trim(p_title) where c.id = p_contest and public.is_group_owner(c.group_id);
  if not found then raise exception 'Solo el organizador puede editar el concurso'; end if;
end $$;

create or replace function public.contest_submit(p_contest uuid, p_photo_url text)
returns void language plpgsql security definer set search_path = public as $$
declare c contests; my_name text;
begin
  select * into c from contests where id = p_contest;
  if not found or not public.is_member(c.group_id) then raise exception 'Concurso no encontrado'; end if;
  if c.status <> 'open' then raise exception 'Ya no se reciben fotos en este concurso'; end if;
  select name into my_name from members where group_id = c.group_id and user_id = auth.uid();
  insert into contest_entries (contest_id, user_id, name, photo_url) values (p_contest, auth.uid(), my_name, p_photo_url)
  on conflict (contest_id, user_id) do update set photo_url = excluded.photo_url, created_at = now();
end $$;

create or replace function public.contest_remove_entry(p_contest uuid, p_user uuid)
returns void language plpgsql security definer set search_path = public as $$
declare c contests;
begin
  select * into c from contests where id = p_contest;
  if not found or not (p_user = auth.uid() or public.is_group_owner(c.group_id)) then
    raise exception 'Solo puedes quitar tu propia foto';
  end if;
  if c.status <> 'open' then raise exception 'Ya empezó la votación'; end if;
  delete from contest_entries where contest_id = p_contest and user_id = p_user;
end $$;

create or replace function public.contest_control(p_contest uuid, p_action text)
returns void language plpgsql security definer set search_path = public as $$
declare c contests;
begin
  select * into c from contests where id = p_contest for update;
  if not found or not public.is_group_owner(c.group_id) then raise exception 'Solo el organizador controla el concurso'; end if;
  if p_action = 'voting' then
    if (select count(*) from contest_entries where contest_id = p_contest) < 2 then
      raise exception 'Se necesitan al menos 2 fotos para votar';
    end if;
    update contests set status = 'voting' where id = p_contest;
  elsif p_action = 'close' then
    update contests set status = 'closed' where id = p_contest;
  elsif p_action = 'reopen' then
    delete from contest_votes where contest_id = p_contest;
    update contests set status = 'open' where id = p_contest;
  else
    raise exception 'Acción no válida';
  end if;
end $$;

create or replace function public.contest_vote(p_contest uuid, p_entry_user uuid)
returns void language plpgsql security definer set search_path = public as $$
declare c contests;
begin
  select * into c from contests where id = p_contest;
  if not found or not public.is_member(c.group_id) then raise exception 'Concurso no encontrado'; end if;
  if c.status <> 'voting' then raise exception 'La votación no está abierta'; end if;
  if p_entry_user = auth.uid() then raise exception 'No puedes votar por tu propia foto 😉'; end if;
  if not exists (select 1 from contest_entries where contest_id = p_contest and user_id = p_entry_user) then
    raise exception 'Esa foto ya no está';
  end if;
  insert into contest_votes (contest_id, voter_id, entry_user) values (p_contest, auth.uid(), p_entry_user)
  on conflict (contest_id, voter_id) do update set entry_user = excluded.entry_user;
end $$;

create or replace function public.contest_state(p_contest uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare c contests;
begin
  select * into c from contests where id = p_contest;
  if not found or not public.is_member(c.group_id) then raise exception 'Concurso no encontrado'; end if;
  return jsonb_build_object(
    'id', c.id, 'title', c.title, 'status', c.status, 'is_owner', public.is_group_owner(c.group_id),
    'voters', (select count(*) from contest_votes where contest_id = p_contest),
    'my_vote', (select entry_user from contest_votes where contest_id = p_contest and voter_id = auth.uid()),
    'entries', coalesce((
      select jsonb_agg(jsonb_build_object('user_id', e.user_id, 'name', e.name, 'photo_url', e.photo_url,
               'me', e.user_id = auth.uid(),
               'votes', case when c.status = 'closed' then
                 (select count(*) from contest_votes v where v.contest_id = p_contest and v.entry_user = e.user_id) end)
             order by e.created_at)
      from contest_entries e where e.contest_id = p_contest), '[]'::jsonb));
end $$;

create or replace function public.delete_contest(p_contest uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  delete from contests c where c.id = p_contest and public.is_group_owner(c.group_id);
  if not found then raise exception 'Solo el organizador puede eliminarlo'; end if;
end $$;

-- Fotos de concursos: carpeta del evento / concurso / usuario.jpg
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('playevent-fotos', 'playevent-fotos', true, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

drop policy if exists "playevent fotos ver" on storage.objects;
create policy "playevent fotos ver" on storage.objects for select to authenticated
  using (bucket_id = 'playevent-fotos' and public.is_member_text((storage.foldername(name))[1]));

drop policy if exists "playevent fotos subir" on storage.objects;
create policy "playevent fotos subir" on storage.objects for insert to authenticated
  with check (bucket_id = 'playevent-fotos' and public.is_member_text((storage.foldername(name))[1])
              and storage.filename(name) = auth.uid()::text || '.jpg');

drop policy if exists "playevent fotos cambiar" on storage.objects;
create policy "playevent fotos cambiar" on storage.objects for update to authenticated
  using (bucket_id = 'playevent-fotos' and storage.filename(name) = auth.uid()::text || '.jpg')
  with check (bucket_id = 'playevent-fotos' and public.is_member_text((storage.foldername(name))[1])
              and storage.filename(name) = auth.uid()::text || '.jpg');

drop policy if exists "playevent fotos borrar" on storage.objects;
create policy "playevent fotos borrar" on storage.objects for delete to authenticated
  using (bucket_id = 'playevent-fotos' and (storage.filename(name) = auth.uid()::text || '.jpg'
         or public.is_owner_text((storage.foldername(name))[1])));

-- ---------- Permisos ----------
do $$
declare f text;
begin
  foreach f in array array[
    'set_group_games(uuid,text[])', 'is_member_text(text)', 'is_owner_text(text)', 'is_group_owner(uuid)',
    'update_raffle(uuid,text,int,int)',
    'trivia_update(uuid,text,int)', 'trivia_questions_admin(uuid)', 'trivia_remove_question(uuid,int)',
    'trivia_add_questions(uuid,jsonb)',
    'create_bingo(uuid,text,text,text[],text)', 'update_bingo(uuid,text,text,text[],text)', 'bingo_state(uuid)',
    'bingo_draw(uuid)', 'bingo_claim(uuid)', 'bingo_restart(uuid)', 'delete_bingo(uuid)',
    'create_vote_game(uuid,text,text[])', 'update_vote_game(uuid,text,text[])', 'vote_state(uuid)',
    'vote_cast(uuid,uuid)', 'vote_control(uuid,text)', 'delete_vote_game(uuid)',
    'create_roulette(uuid,text,text[])', 'update_roulette(uuid,text,text[])', 'roulette_spin(uuid)',
    'delete_roulette(uuid)',
    'create_contest(uuid,text)', 'update_contest(uuid,text)', 'contest_submit(uuid,text)',
    'contest_remove_entry(uuid,uuid)', 'contest_control(uuid,text)', 'contest_vote(uuid,uuid)',
    'contest_state(uuid)', 'delete_contest(uuid)'
  ] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

notify pgrst, 'reload schema';
