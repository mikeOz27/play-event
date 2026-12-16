import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';
import { BANK, PACKS, BINGO_WORDS, VOTE_PROMPTS, CHALLENGES, CONTEST_IDEAS } from './trivia-bank.js?v=16';

const app = document.getElementById('app');
const meBtn = document.getElementById('me');

const configured = SUPABASE_URL && !SUPABASE_URL.includes('TU-PROYECTO');
const sb = configured ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;
let user = null;

const MIN_PLAYERS = 6;               // mínimo de personas para sortear (igual que en draw_group)
const AVATAR_BUCKET = 'amigo-avatars';

/* ---------- utilidades ---------- */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const $ = (sel) => app.querySelector(sel);

function toast(msg, isError = false) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.className = 'show' + (isError ? ' error' : '');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.className = ''), 3200);
}

function errMsg(e) {
  const m = e?.message || String(e);
  const map = {
    'Invalid login credentials': 'Correo o contraseña incorrectos',
    'User already registered': 'Ese correo ya tiene cuenta. Usa "Entrar".',
    'Email not confirmed': 'Tu correo aún no está confirmado',
  };
  if (map[m]) return map[m];
  if (m.startsWith('ELIMINADO: ')) return m.slice(11);
  if (m.includes('Failed to fetch') || m.includes('NetworkError') || m.includes('Load failed'))
    return 'No se pudo conectar con Supabase. Revisa tu conexión e intenta de nuevo.';
  if (m.includes('Invalid API key')) return 'La clave de config.js no es válida (usa la anon/publishable)';
  if (m.includes('at least 6')) return 'La contraseña debe tener al menos 6 caracteres';
  if (m.includes('should be different')) return 'La nueva contraseña debe ser distinta a la actual';
  if (m.includes('rate limit')) return 'Demasiados intentos, espera un momento';
  return m;
}

async function busy(btn, fn) {
  if (btn) btn.disabled = true;
  try { await fn(); }
  catch (e) { toast(errMsg(e), true); }
  finally { if (btn) btn.disabled = false; }
}

const svg = (paths, size = 18) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor"
  stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
const TRASH = svg('<path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/>');
const EYE = svg('<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>', 20);
const EYE_OFF = svg('<path d="M3 3l18 18"/><path d="M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.6 6.6A17 17 0 0 0 2 12s3.5 7 10 7a9.7 9.7 0 0 0 5.4-1.6"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>', 20);
const CAMERA = svg('<path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="3.5"/>');

// La lista de deseos se guarda como texto, un deseo por línea.
const parseWishes = (text) => String(text || '').split('\n').map((s) => s.trim()).filter(Boolean);
const wishListHtml = (items) => `<ul class="wish-list">${items.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>`;

const myName = () => user?.user_metadata?.name || user?.email?.split('@')[0] || 'Yo';
const myAvatar = () => user?.user_metadata?.avatar_url || '';
const joinLink = (code) => `${location.origin}${location.pathname}#/unirse/${code}`;
const fmtDate = (d) => d
  ? new Date(d + 'T12:00:00').toLocaleDateString('es', { day: 'numeric', month: 'long', year: 'numeric' })
  : '';
const fmtShortDate = (d) => new Date(d + 'T12:00:00').toLocaleDateString('es', { day: 'numeric', month: 'short' });
const daysUntil = (d) => {
  if (!d) return null;
  const today = new Date(); today.setHours(0, 0, 0, 0);
  return Math.round((new Date(d + 'T00:00:00') - today) / 86400000);
};
// "50000" o "$ 50,000" -> "$50.000". Si no hay números, deja el texto igual.
const fmtMoney = (v) => {
  const digits = String(v ?? '').replace(/\D/g, '');
  if (!digits) return String(v ?? '').trim();
  return '$' + Number(digits.slice(0, 12)).toLocaleString('es-CO');
};
const go = (hash) => { if (location.hash === hash) route(); else location.hash = hash; };

// Foto o iniciales
function avatar(name, url, size = 36) {
  const initials = String(name || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  const style = `width:${size}px;height:${size}px;font-size:${Math.round(size * 0.4)}px`;
  return url
    ? `<img class="avatar" src="${esc(url)}" alt="" style="${style}" loading="lazy">`
    : `<span class="avatar initials" style="${style}" aria-hidden="true">${esc(initials)}</span>`;
}

/* ---------- tipos de juego y campos del evento ---------- */
const KINDS = {
  navidad: { label: 'Amigo navideño', short: 'Navideño', icon: '🎄', friend: 'amigo navideño' },
  secreto: { label: 'Amigo secreto', short: 'Secreto', icon: '🤫', friend: 'amigo secreto' },
};
const kindOf = (g) => KINDS[g?.kind] || KINDS.navidad;

// Campos compartidos por "Crear" y "Editar" (g = evento existente o vacío)
function eventFields(g = {}) {
  const kind = KINDS[g.kind] ? g.kind : 'navidad';
  return `
    <div class="field-label">Tipo de juego</div>
    <div class="segmented two" role="group" aria-label="Tipo de juego">
      ${Object.entries(KINDS).map(([id, k]) => `
        <button type="button" data-kind="${id}" class="${kind === id ? 'selected' : ''}" aria-pressed="${kind === id}" title="${k.label}">${k.icon} ${k.short}</button>`).join('')}
    </div>
    <input type="hidden" name="kind" value="${kind}">
    <label>Nombre del evento<input name="name" required maxlength="80" value="${esc(g.name || '')}" placeholder="Navidad familia 2026"></label>
    <div class="row">
      <label>Presupuesto (opcional)<input name="budget" inputmode="numeric" maxlength="16" value="${esc(g.budget ? fmtMoney(g.budget) : '')}" placeholder="$50.000"></label>
      <label>Fecha del intercambio<input name="date" type="date" value="${esc(g.event_date || '')}"></label>
    </div>
    <label>Máximo de personas (opcional)<input name="max" type="number" inputmode="numeric" min="${MIN_PLAYERS}" max="200" value="${esc(g.max_members || '')}" placeholder="Sin límite · mínimo ${MIN_PLAYERS}"></label>
    <label>Detalles (opcional)<textarea name="notes" rows="2" maxlength="300" placeholder="Lugar, hora, reglas… Ej: Casa de la abuela, 7 p.m., regalo envuelto">${esc(g.notes || '')}</textarea></label>
    ${gamesFields(groupGames(g))}`;
}

function wireEventFields(form) {
  const budget = form.elements.budget;
  budget.oninput = () => { budget.value = budget.value.replace(/\D/g, '') ? fmtMoney(budget.value) : ''; };
  form.querySelectorAll('[data-kind]').forEach((b) => b.onclick = () => {
    form.elements.kind.value = b.dataset.kind;
    form.querySelectorAll('[data-kind]').forEach((x) => {
      x.classList.toggle('selected', x === b); x.setAttribute('aria-pressed', x === b);
    });
  });
}

// Lee el formulario y lo convierte en parámetros para create_group / update_group
function eventParams(form) {
  const f = Object.fromEntries(new FormData(form));
  const max = f.max ? Number(f.max) : null;
  if (max != null && (!Number.isInteger(max) || max < MIN_PLAYERS || max > 200))
    throw new Error(`El máximo de personas debe estar entre ${MIN_PLAYERS} y 200`);
  return {
    p_name: f.name.trim(), p_budget: fmtMoney(f.budget) || null, p_date: f.date || null,
    p_kind: f.kind, p_max: max, p_notes: f.notes.trim() || null,
  };
}

/* ---------- temas ---------- */
const THEMES = {
  b: { name: 'Noche de pino', desc: 'Verde, nieve y dorado' },
  a: { name: 'Nieve suave', desc: 'Claro con luces de colores' },
  c: { name: 'Bastón de caramelo', desc: 'Rojo cálido y festivo' },
  e: { name: 'Misterio', desc: 'Violeta, antifaz y signos ?', icon: '🎭', tap: 'Voltea la carta para descubrir a tu' },
  d: { name: 'Sobre sellado', desc: 'Carta confidencial con sello', icon: '✉️', tap: 'Rompe el sello para ver a tu' },
  f: { name: 'Confeti', desc: 'Fiesta de colores', icon: '🎉', tap: 'Raspa para descubrir a tu' },
};
const MODES = { light: 'Claro', dark: 'Oscuro', auto: 'Automático' };
const prefs = {
  theme: THEMES[localStorage.getItem('theme')] ? localStorage.getItem('theme') : 'b',
  mode: MODES[localStorage.getItem('mode')] ? localStorage.getItem('mode') : 'auto',
  motion: localStorage.getItem('motion') === 'off' ? 'off' : 'on',
};
const darkQuery = matchMedia('(prefers-color-scheme: dark)');

// Qué tipo de evento se está viendo (cambia el nombre de arriba, no el tema)
let scene = 'navidad';
const kindCache = JSON.parse(localStorage.getItem('kinds') || '{}');   // código -> tipo, evita parpadeos
function rememberKind(code, kind) {
  if (kindCache[code] === kind) return;
  kindCache[code] = kind;
  localStorage.setItem('kinds', JSON.stringify(kindCache));
}
function setScene(kind) {
  scene = kind === 'secreto' ? 'secreto' : 'navidad';
  applyTheme();
}

function applyTheme() {
  const root = document.documentElement;
  const theme = prefs.theme;
  const changed = root.dataset.theme !== theme;
  root.dataset.theme = theme;
  if (changed) document.getElementById('snow')?.remove();
  ensureSnow();
  const brand = document.querySelector('.brand');
  if (brand) brand.innerHTML = '<span aria-hidden="true">🎉</span> PlayEvent';
  document.title = 'PlayEvent';
  root.dataset.mode = prefs.mode === 'auto' ? (darkQuery.matches ? 'dark' : 'light') : prefs.mode;
  root.dataset.motion = prefs.motion;
}
darkQuery.addEventListener('change', applyTheme);

function setPrefs(next, { sync = true } = {}) {
  Object.assign(prefs, next);
  localStorage.setItem('theme', prefs.theme);
  localStorage.setItem('mode', prefs.mode);
  localStorage.setItem('motion', prefs.motion);
  applyTheme();
  // Se guarda también en la cuenta para que te siga en otros dispositivos
  if (sync && user) sb.auth.updateUser({ data: { theme: prefs.theme, mode: prefs.mode } }).catch(() => {});
}

function loadPrefsFromAccount() {
  const md = user?.user_metadata || {};
  if (THEMES[md.theme] || MODES[md.mode]) {
    setPrefs({
      theme: THEMES[md.theme] ? md.theme : prefs.theme,
      mode: MODES[md.mode] ? md.mode : prefs.mode,
    }, { sync: false });
  }
}

/* ---------- escena: nieve en todas las páginas ---------- */
const CONFETTI = ['#ff5a5f', '#ffd23f', '#0e9f8f', '#5b8cff', '#ff9f43', '#c86bfa'];
function ensureSnow() {
  if (document.getElementById('snow')) return;
  const snow = document.createElement('div');
  snow.id = 'snow';
  snow.setAttribute('aria-hidden', 'true');
  const theme = document.documentElement.dataset.theme;
  if (theme === 'f') {
    snow.innerHTML = Array.from({ length: 34 }, (_, i) => `<i style="left:${Math.random() * 100}%;
      background:${CONFETTI[i % CONFETTI.length]};animation-duration:${5 + Math.random() * 5}s,${1 + Math.random() * 2}s;
      animation-delay:-${Math.random() * 10}s,0s;opacity:${0.55 + Math.random() * 0.45}"></i>`).join('');
    document.body.prepend(snow);
    return;
  }
  const flakes = theme === 'd' ? ['✉'] : theme === 'e' ? ['?'] : ['❄', '❅', '•', '❆', '•'];
  const count = theme === 'd' ? 16 : theme === 'e' ? 20 : 36;
  snow.innerHTML = Array.from({ length: count }, (_, i) => {
    const size = 8 + Math.random() * 14;
    return `<span style="left:${Math.random() * 100}%;font-size:${size}px;
      animation-duration:${8 + Math.random() * 10}s,${3 + Math.random() * 3}s;
      animation-delay:-${Math.random() * 16}s,-${Math.random() * 3}s;
      opacity:${0.35 + Math.random() * 0.6}">${flakes[i % flakes.length]}</span>`;
  }).join('');
  document.body.prepend(snow);
}

const LIGHTS = `<div class="lights" aria-hidden="true">${
  Array.from({ length: 11 }, (_, i) => `<i style="animation-delay:${(i % 4) * 0.35}s"></i>`).join('')}</div>`;

function updateHeader() {
  if (!meBtn) return;
  meBtn.hidden = !user;
  if (user) meBtn.innerHTML = avatar(myName(), myAvatar(), 34);
}

/* ---------- router ---------- */
async function route() {
  if (!sb) return renderSetup();
  document.body.classList.toggle('festive', !user);
  updateHeader();
  if (!user) return renderAuth();

  stopTimers();
  const [view, param, sub, extra] = (location.hash.slice(2) || '').split('/');
  setScene(view === 'g' && param ? kindCache[param.toUpperCase()] : 'navidad');
  try {
    if (view === 'unirse' && param) return await joinByCode(param.toUpperCase());
    if (view === 'g' && param && sub === 'rifa') return await renderRaffle(param.toUpperCase());
    if (view === 'g' && param && sub === 'trivia' && extra) return await renderTriviaGame(param.toUpperCase(), extra);
    if (view === 'g' && param && sub === 'trivia') return await renderTriviaHome(param.toUpperCase());
    if (view === 'g' && param && sub === 'bingo' && extra) return await renderBingo(param.toUpperCase(), extra);
    if (view === 'g' && param && sub === 'bingo') return await renderGameList(param.toUpperCase(), 'bingo', {
      intro: 'Cada quien recibe su cartón en el celular. Gana quien complete primero.', addLabel: 'Nuevo bingo (precargado)',
      status: (b) => ({ lobby: '⏳ Por empezar', playing: '🔴 En juego', finished: `🏁 Ganó ${b.winner_name || ''}` }[b.status]),
      create: (g) => DEFAULT_GAME.bingo(g) });
    if (view === 'g' && param && sub === 'votos' && extra) return await renderVotes(param.toUpperCase(), extra);
    if (view === 'g' && param && sub === 'votos') return await renderGameList(param.toUpperCase(), 'votos', {
      intro: 'Sale una frase y todos votan en secreto por alguien del evento.', addLabel: 'Nueva votación (precargada)',
      status: (v) => ({ lobby: `⏳ ${v.prompts.length} frases`, voting: `🔴 Frase ${v.current + 1}`, reveal: `🔴 Frase ${v.current + 1}`, finished: '🏁 Terminada' }[v.status]),
      create: (g) => DEFAULT_GAME.votos(g) });
    if (view === 'g' && param && sub === 'ruleta') return await renderRoulette(param.toUpperCase());
    if (view === 'g' && param && sub === 'concurso' && extra) return await renderContest(param.toUpperCase(), extra);
    if (view === 'g' && param && sub === 'concurso') return await renderGameList(param.toUpperCase(), 'concurso', {
      intro: 'Cada quien sube su foto y todos votan por la mejor.', addLabel: 'Nuevo concurso',
      status: (c) => ({ open: '📸 Recibiendo fotos', voting: '🗳️ Votación abierta', closed: '🏁 Terminado' }[c.status]),
      create: (g) => {
        const title = prompt(`Nombre del concurso (ideas: ${CONTEST_IDEAS.join(', ')}):`, CONTEST_IDEAS[1]);
        if (!title || !title.trim()) return Promise.resolve({ error: new Error('Escribe un nombre para el concurso') });
        return sb.rpc('create_contest', { p_group: g.id, p_title: title.trim() });
      } });
    if (view === 'g' && param) return await renderGroup(param.toUpperCase());
    if (view === 'ajustes') return renderSettings();
    return await renderHome();
  } catch (e) {
    app.innerHTML = `<section class="card center"><p>${esc(errMsg(e))}</p><a class="btn" href="#/">Volver</a></section>`;
  }
}

/* ---------- vistas ---------- */
function renderSetup() {
  app.innerHTML = `
    <section class="card">
      <h1>Falta configurar</h1>
      <p class="muted">Edita <code>config.js</code> con la URL y la clave pública de tu proyecto de Supabase.
      Revisa el README para los pasos.</p>
    </section>`;
}

function passwordField(name, autocomplete) {
  return `<span class="pass-field">
    <input name="${name}" type="password" required minlength="6" autocomplete="${autocomplete}">
    <button type="button" class="pass-toggle" aria-label="Ver contraseña" title="Ver contraseña">${EYE}</button>
  </span>`;
}
function wirePasswordToggles() {
  app.querySelectorAll('.pass-toggle').forEach((btn) => btn.onclick = () => {
    const input = btn.previousElementSibling;
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    btn.innerHTML = show ? EYE_OFF : EYE;
    const label = show ? 'Ocultar contraseña' : 'Ver contraseña';
    btn.setAttribute('aria-label', label);
    btn.title = label;
    input.focus();
  });
}

function renderAuth(mode = 'login') {
  const signup = mode === 'signup';
  const joining = location.hash.startsWith('#/unirse/');
  app.innerHTML = `
    <div class="hero">
      <div class="gift" aria-hidden="true">🎁</div>
      <p class="hero-title">PlayEvent</p>
      <p class="hero-sub">${joining
        ? 'Te invitaron a un evento 🎉 Entra o crea tu cuenta para unirte.'
        : 'Amigo secreto, rifas y trivia para tus reuniones ✨'}</p>
    </div>
    <section class="card auth-card">
      ${LIGHTS}
      <h1>${signup ? 'Crear cuenta' : '¡Hola de nuevo!'}</h1>
      <p class="muted">${signup ? 'Solo toma un minuto.' : 'Entra para ver tu sorteo.'}</p>
      <form id="f">
        ${signup ? '<label>Tu nombre<input name="name" required maxlength="60" autocomplete="name" placeholder="Como te conoce la familia"></label>' : ''}
        <label>Correo<input name="email" type="email" required autocomplete="email"></label>
        <label>Contraseña ${passwordField('password', signup ? 'new-password' : 'current-password')}</label>
        <button class="btn primary block" type="submit">${signup ? 'Crear cuenta' : 'Entrar'}</button>
      </form>
      <p class="switch">${signup ? '¿Ya tienes cuenta?' : '¿Primera vez?'}
        <button class="link" id="sw">${signup ? 'Entrar' : 'Crear cuenta'}</button></p>
    </section>`;

  $('#sw').onclick = () => renderAuth(signup ? 'login' : 'signup');
  wirePasswordToggles();
  $('#f').onsubmit = (ev) => {
    ev.preventDefault();
    const f = Object.fromEntries(new FormData(ev.target));
    busy(ev.submitter, async () => {
      if (signup) {
        const { data, error } = await sb.auth.signUp({
          email: f.email.trim(), password: f.password,
          options: { data: { name: f.name.trim(), theme: prefs.theme, mode: prefs.mode } },
        });
        if (error) throw error;
        if (!data.session) toast('Revisa tu correo para confirmar la cuenta');
      } else {
        const { error } = await sb.auth.signInWithPassword({ email: f.email.trim(), password: f.password });
        if (error) throw error;
      }
    });
  };
}

async function renderHome() {
  // Sin nombre, o con un nombre que es solo el inicio del correo -> pedir cómo le llama la familia
  const savedName = user?.user_metadata?.name?.trim() || '';
  const hasName = Boolean(savedName) && savedName.toLowerCase() !== (user?.email || '').split('@')[0].toLowerCase();
  app.innerHTML = '<p class="loading">Cargando…</p>';
  const { data, error } = await sb.from('members')
    .select('joined_at, group:groups(name, code, drawn_at, event_date, budget, kind)')
    .eq('user_id', user.id)
    .order('joined_at', { ascending: false });
  if (error) throw error;
  const groups = (data || []).map((r) => r.group).filter(Boolean);
  groups.forEach((g) => rememberKind(g.code, g.kind));

  // Avisos de grupos de los que te quitaron (se pueden cerrar)
  const { data: removals } = await sb.rpc('my_removals');
  const dismissed = JSON.parse(localStorage.getItem('dismissedRemovals') || '[]');
  const notices = (removals || []).filter((r) => !dismissed.includes(r.removed_at));

  app.innerHTML = `
    <div class="page-hero">
      <span class="hero-tree" aria-hidden="true">🎄</span>
      <h1>${hasName ? `Hola, ${esc(myName())} 👋` : 'Hola 👋'}</h1>
      <p class="hero-muted">Crea un amigo navideño o amigo secreto, o únete con un código.</p>
    </div>

    ${notices.map((r) => `
    <section class="card notice">
      <button class="icon-btn notice-close" data-dismiss="${esc(r.removed_at)}" aria-label="Cerrar aviso" title="Cerrar">✕</button>
      <h2>🚫 Te quitaron de «${esc(r.group_name)}»</h2>
      <p class="muted small" style="margin:0">Si quieres volver, pide al organizador un nuevo código o enlace y escríbelo abajo en "Unirme a un grupo".</p>
    </section>`).join('')}

    ${hasName ? '' : `
    <section class="card">
      <h2>¿Cómo te llama tu familia?</h2>
      <p class="muted small">Así aparecerás en los grupos y en el sorteo.</p>
      <form id="set-name" class="row" style="grid-template-columns:1fr auto">
        <input name="name" required maxlength="60" autocomplete="given-name" placeholder="Ej: Mike, Tía Lucy, Abuelo" aria-label="Tu nombre">
        <button class="btn primary" type="submit">Guardar</button>
      </form>
    </section>`}

    ${groups.length ? `
    <section class="card">
      <h2>Mis grupos</h2>
      <ul class="list">
        ${groups.map((g) => {
          const d = daysUntil(g.event_date);
          const sub = [kindOf(g).label, g.event_date && fmtDate(g.event_date), g.budget && fmtMoney(g.budget)].filter(Boolean).join(' · ');
          return `
          <li><a class="group-link" href="#/g/${esc(g.code)}">
            <span class="group-icon" aria-hidden="true">${g.drawn_at ? '🎁' : kindOf(g).icon}</span>
            <span class="grow"><strong>${esc(g.name)}</strong>
              ${sub ? `<br><span class="muted small">${esc(sub)}</span>` : ''}</span>
            <span class="badge ${g.drawn_at ? 'ok' : ''}">${g.drawn_at ? 'Sorteado'
              : d != null && d >= 0 ? (d === 0 ? '¡Hoy!' : `${d} días`) : 'Esperando'}</span>
          </a></li>`;
        }).join('')}
      </ul>
    </section>` : ''}

    <section class="card">
      <h2>Unirme a un grupo</h2>
      <form id="join" class="row" style="grid-template-columns:1fr auto">
        <input name="code" class="code-input" required maxlength="6" placeholder="CÓDIGO" aria-label="Código del grupo">
        <button class="btn dark" type="submit">Unirme</button>
      </form>
    </section>

    <section class="card">
      <h2>Crear un evento</h2>
      <form id="create">
        ${eventFields()}
        <button class="btn primary block" type="submit">Crear evento</button>
      </form>
    </section>`;

  $('#join').onsubmit = (ev) => {
    ev.preventDefault();
    go('#/unirse/' + new FormData(ev.target).get('code').trim().toUpperCase());
  };
  app.querySelectorAll('[data-dismiss]').forEach((b) => b.onclick = () => {
    localStorage.setItem('dismissedRemovals', JSON.stringify([...dismissed, b.dataset.dismiss]));
    b.closest('.notice').remove();
  });
  const setName = $('#set-name');
  if (setName) setName.onsubmit = (ev) => {
    ev.preventDefault();
    const name = new FormData(ev.target).get('name').replace(/\s+/g, ' ').trim();
    if (!name) return;
    busy(ev.submitter, async () => {
      await saveProfile({ name });
      toast(`¡Listo, ${name}!`);
      renderHome();
    });
  };
  wireEventFields($('#create'));

  $('#create').onsubmit = (ev) => {
    ev.preventDefault();
    busy(ev.submitter, async () => {
      const games = readGames(ev.target);
      const { data: code, error } = await sb.rpc('create_group', { ...eventParams(ev.target), p_my_name: myName() });
      if (error) throw error;
      const { data: ng } = await sb.from('groups').select('*').eq('code', code).single();
      if (ng) {
        const { error: e2 } = await sb.rpc('set_group_games', { p_group: ng.id, p_games: games });
        if (e2) throw e2;
        await ensureDefaults({ ...ng, games }).catch(() => {});
      }
      toast('Evento creado. ¡Comparte el enlace!');
      go('#/g/' + code);
    });
  };
}

async function joinByCode(code) {
  app.innerHTML = '<p class="loading">Uniéndote al grupo…</p>';
  const { data, error } = await sb.rpc('join_group', { p_code: code, p_my_name: myName() });
  if (error?.message?.startsWith('ELIMINADO')) {
    const { data: acc } = await sb.rpc('group_access', { p_code: code });
    return renderRemoved(acc?.[0]?.group_name);
  }
  if (error) throw error;
  location.replace('#/g/' + data);
}

// Pantalla para quien fue quitado del grupo
function renderRemoved(groupName) {
  app.innerHTML = `
    <section class="card center removed">
      <div class="removed-icon" aria-hidden="true">🚫</div>
      <h1>Fuiste eliminado de este grupo</h1>
      <p class="muted">${groupName
        ? `El organizador te quitó de <strong>«${esc(groupName)}»</strong>.`
        : 'El organizador te quitó de este grupo.'}
        Si crees que es un error, pídele un <strong>nuevo código o enlace</strong> para volver a unirte.</p>
      <form id="rejoin" class="row" style="grid-template-columns:1fr auto;margin:18px 0 12px">
        <input name="code" class="code-input" required maxlength="6" placeholder="NUEVO CÓDIGO" aria-label="Nuevo código del grupo">
        <button class="btn primary" type="submit">Unirme</button>
      </form>
      <a class="btn" href="#/">Ir a mis grupos</a>
    </section>`;
  $('#rejoin').onsubmit = (ev) => {
    ev.preventDefault();
    go('#/unirse/' + new FormData(ev.target).get('code').trim().toUpperCase());
  };
}

async function renderGroup(code) {
  app.innerHTML = '<p class="loading">Cargando…</p>';
  const { data: g, error } = await sb.from('groups').select('*').eq('code', code).maybeSingle();
  if (error) throw error;
  if (!g) {
    const { data: acc } = await sb.rpc('group_access', { p_code: code });
    const status = acc?.[0]?.status;
    if (status === 'removed') return renderRemoved(acc[0].group_name);
    app.innerHTML = `
      <section class="card center">
        <p>${status === 'not_found' ? 'Este código ya no existe o cambió. Pide el enlace nuevo al organizador.' : 'No eres parte de este grupo todavía.'}</p>
        <div class="actions" style="justify-content:center">
          ${status === 'not_found' ? '' : `<a class="btn primary" href="#/unirse/${esc(code)}">Unirme</a>`}
          <a class="btn" href="#/">Volver</a>
        </div>
      </section>`;
    return;
  }

  const { data: members, error: e2 } = await sb.from('members')
    .select('user_id, name, wishlist, avatar_url').eq('group_id', g.id).order('joined_at');
  if (e2) throw e2;

  let match = null;
  if (g.drawn_at) {
    const { data, error: e3 } = await sb.rpc('my_match', { p_group: g.id });
    if (e3) throw e3;
    match = data?.[0] || null;
  }

  const isOwner = g.owner_id === user.id;
  if (isOwner) ensureDefaults(g).catch(() => {});
  const me = members.find((m) => m.user_id === user.id);
  const link = joinLink(g.code);
  const K = kindOf(g);
  rememberKind(g.code, g.kind);
  setScene(g.kind);
  const secret = g.kind === 'secreto';
  const waText = encodeURIComponent(`🎁 Únete a nuestro ${K.friend} "${g.name}": ${link}`);
  const full = g.max_members != null && members.length >= g.max_members;
  const days = daysUntil(g.event_date);
  const missing = Math.max(0, MIN_PLAYERS - members.length);

  const chips = [
    g.budget && `<div class="chip"><b>${esc(fmtMoney(g.budget))}</b>presupuesto</div>`,
    g.event_date && (days != null && days > 0
      ? `<div class="chip"><b>${days} ${days === 1 ? 'día' : 'días'}</b>para el ${esc(fmtShortDate(g.event_date))}</div>`
      : `<div class="chip"><b>${days === 0 ? '¡Hoy!' : esc(fmtShortDate(g.event_date))}</b>intercambio</div>`),
    `<div class="chip"><b>${members.length}${g.max_members ? `/${g.max_members}` : ''}</b>${g.max_members ? 'cupos' : members.length === 1 ? 'persona' : 'personas'}</div>`,
  ].filter(Boolean);

  app.innerHTML = `
    <a href="#/" class="link small back">← Mis grupos</a>
    <div class="page-hero group-hero">
      <span class="hero-tree" aria-hidden="true">${THEMES[prefs.theme].icon || K.icon}</span>
      <span class="kind-tag">${K.icon} ${K.label}</span>
      <h1>${esc(g.name)}</h1>
      ${g.event_date ? `<p class="hero-muted">Intercambio el ${esc(fmtDate(g.event_date))}</p>` : ''}
      ${days != null && days > 0 ? `<div class="countdown"><b>${days}</b>${days === 1 ? 'día' : 'días'} para el intercambio</div>` : ''}
    </div>
    <div class="chips" style="grid-template-columns:repeat(${chips.length},1fr)">${chips.join('')}</div>
    ${g.notes ? `<section class="card details"><h2>📍 Detalles</h2><p class="pre">${esc(g.notes)}</p></section>` : ''}
    <section class="card games">
      <h2>🎉 Juegos para la reunión</h2>
      <div class="game-grid">
        ${groupGames(g).map((k) => `
          <a class="game-tile" href="#/g/${esc(g.code)}/${k}"><span class="gt-ico" aria-hidden="true">${GAMES[k].icon}</span>
            <strong>${GAMES[k].name}</strong><span class="muted small">${GAMES[k].desc}</span></a>`).join('')}
      </div>
    </section>
    ${isOwner ? `
      <div class="center edit-row"><button class="btn" id="edit-toggle" aria-expanded="false">✏️ Editar evento</button></div>
      <section class="card" id="edit-card" hidden>
        <h2>Editar evento</h2>
        <form id="edit">
          ${eventFields(g)}
          <div class="actions">
            <button class="btn primary" type="submit">Guardar cambios</button>
            <button class="btn" type="button" id="edit-cancel">Cancelar</button>
          </div>
        </form>
      </section>` : ''}

    ${g.drawn_at ? `
      <section class="card">
        ${match ? `
          <button class="reveal" id="reveal" aria-label="Revelar a tu ${K.friend}">
            <span class="face front">
              <span class="stamp">Top secret</span>
              <span class="art" aria-hidden="true">
                <span class="art-a"><span class="box"><span class="lid"></span><span class="bow">🎀</span></span></span>
                <span class="art-b">🎁</span>
                <span class="art-c"><span class="ornament"></span></span>
                <span class="art-d"><span class="envelope"><span class="flap"></span><span class="seal">S</span></span></span>
                <span class="art-e"><span class="qcard">?</span></span>
                <span class="art-f"><span class="scratch">RASPA AQUÍ<span class="coin">🪙</span></span></span>
              </span>
              <span class="small muted">${THEMES[prefs.theme].tap || 'Toca para descubrir a tu'} ${K.friend}</span>
            </span>
            <span class="face back">
              ${avatar(match.name, match.avatar_url, 56)}
              <span class="muted small">Te tocó regalarle a</span>
              <span class="name">${esc(match.name)}</span>
              <span class="muted small">🤫 Es un secreto</span>
            </span>
          </button>
          <div id="their-wishes" hidden style="margin-top:16px">
            <h2>Su lista de deseos</h2>
            ${parseWishes(match.wishlist).length ? wishListHtml(parseWishes(match.wishlist))
              : '<p class="muted small">Aún no ha escrito nada. ¡Vuelve más tarde!</p>'}
          </div>`
        : '<p class="muted">Te uniste después del sorteo. Pide al organizador que lo rehaga.</p>'}
      </section>`
    : `
      <section class="card">
        <h2>Invita a la familia</h2>
        ${full ? `<p class="full-note">El grupo está lleno (${g.max_members} personas).${isOwner ? ' Puedes ampliar el cupo en "Editar evento".' : ''}</p>` : ''}
        <div class="share">
          <div><div class="muted small">Código</div><div class="code">${esc(g.code)}</div></div>
          <div class="actions">
            <button class="btn" id="copy">Copiar enlace</button>
            ${isOwner ? '<button class="btn" id="new-code" title="Crea un código nuevo; el actual deja de funcionar">Nuevo código</button>' : ''}
            <a class="btn" target="_blank" rel="noopener" href="https://wa.me/?text=${waText}">WhatsApp</a>
          </div>
        </div>
        <p class="muted small">Cada persona crea su cuenta con su correo y queda en el grupo.
          ${isOwner ? `Cuando estén todos (mínimo ${MIN_PLAYERS}), haz el sorteo.` : 'El organizador hará el sorteo cuando estén todos.'}</p>
        ${isOwner ? `<button class="btn primary block" id="draw" ${missing ? 'disabled' : ''}>
          ${missing ? (missing === 1 ? 'Falta 1 persona para sortear' : `Faltan ${missing} personas para sortear`) : 'Hacer el sorteo 🎲'}</button>` : ''}
      </section>`}

    <section class="card">
      <h2>Participantes (${members.length})</h2>
      <p class="muted small secret-hint">🤫 Los nombres están ocultos. Toca uno para verlo.</p>
      <div class="${secret && g.drawn_at ? 'secret-names' : ''}">
        ${members.map((m) => `
          <div class="person ${m.user_id === user.id ? '' : 'other'}">
            <span class="person-info">${avatar(m.name, m.avatar_url, 34)}
              <span>${esc(m.name)}
                ${m.user_id === user.id ? '<span class="muted small">(tú)</span>' : ''}
                ${m.user_id === g.owner_id ? '<span class="badge">organiza</span>' : ''}</span></span>
            ${isOwner && m.user_id !== user.id
              ? `<button class="icon-btn" data-remove="${esc(m.user_id)}" title="Quitar a ${esc(m.name)}" aria-label="Quitar a ${esc(m.name)}">${TRASH}</button>` : ''}
          </div>`).join('')}
      </div>
    </section>

    <section class="card">
      <h2>Mi lista de deseos</h2>
      <p class="muted small">Agrega ideas de regalo, una por una. Las verá quien te tocó.</p>
      <ul class="wish-list editable" id="my-wishes"></ul>
      <form id="wish" class="row" style="grid-template-columns:1fr auto">
        <input name="wish" maxlength="120" required placeholder="Ej: un libro de misterio" aria-label="Nuevo deseo">
        <button class="btn dark" type="submit">Agregar</button>
      </form>
    </section>

    ${isOwner ? `
      <section class="center">
        <div class="actions" style="justify-content:center">
          ${g.drawn_at ? '<button class="btn" id="reset">Deshacer sorteo</button>' : ''}
          <button class="btn danger" id="del">Eliminar grupo</button>
        </div>
      </section>` : ''}`;

  /* eventos */
  const editCard = $('#edit-card');
  if (editCard) {
    const toggle = $('#edit-toggle');
    const setOpen = (open) => {
      editCard.hidden = !open; toggle.setAttribute('aria-expanded', open);
      toggle.textContent = open ? 'Cerrar edición' : '✏️ Editar evento';
      if (open) editCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
    toggle.onclick = () => setOpen(editCard.hidden);
    $('#edit-cancel').onclick = () => setOpen(false);
    wireEventFields($('#edit'));
    $('#edit').onsubmit = (ev) => {
      ev.preventDefault();
      busy(ev.submitter, async () => {
        const games = readGames(ev.target);
        const { error } = await sb.rpc('update_group', { ...eventParams(ev.target), p_group: g.id });
        if (error) throw error;
        const { error: e2 } = await sb.rpc('set_group_games', { p_group: g.id, p_games: games });
        if (e2) throw e2;
        await ensureDefaults({ ...g, games }).catch(() => {});
        toast('Evento actualizado');
        renderGroup(code);
      });
    };
  }

  app.querySelectorAll('.secret-names .person.other .person-info').forEach((el) =>
    el.onclick = () => el.parentElement.classList.toggle('peek'));

  const reveal = $('#reveal');
  if (reveal) reveal.onclick = () => {
    reveal.classList.toggle('open');
    $('#their-wishes').hidden = !reveal.classList.contains('open');
  };

  const copy = $('#copy');
  if (copy) copy.onclick = async () => {
    try { await navigator.clipboard.writeText(link); toast('Enlace copiado'); }
    catch { prompt('Copia este enlace:', link); }
  };

  const newCode = $('#new-code');
  if (newCode) newCode.onclick = () => {
    if (!confirm('¿Crear un código nuevo?\n\nEl código y el enlace actuales dejarán de funcionar. Quienes ya están en el grupo no se ven afectados.')) return;
    busy(newCode, async () => {
      const { data: fresh, error } = await sb.rpc('new_code', { p_group: g.id });
      if (error) throw error;
      toast(`Nuevo código: ${fresh}. Comparte el enlace nuevo.`);
      location.replace('#/g/' + fresh);
    });
  };

  const draw = $('#draw');
  if (draw) draw.onclick = () => {
    if (!confirm(`¿Sortear entre ${members.length} personas? Después nadie más podrá unirse sin rehacer el sorteo.`)) return;
    busy(draw, async () => {
      const { error } = await sb.rpc('draw_group', { p_group: g.id });
      if (error) throw error;
      toast('¡Sorteo hecho! Cada quien ya puede ver su amigo.');
      renderGroup(code);
    });
  };

  app.querySelectorAll('[data-remove]').forEach((b) => b.onclick = () => {
    const m = members.find((x) => x.user_id === b.dataset.remove);
    const warn = g.drawn_at
      ? `\n\nEl sorteo ya se hizo: al quitarlo se deshará y tendrás que sortear de nuevo.`
      : '';
    if (!confirm(`¿Quitar a ${m.name} del grupo?\n\nYa no podrá entrar con el código actual; para volver necesitará uno nuevo.${warn}`)) return;
    busy(b, async () => {
      const { error } = await sb.rpc('remove_member', { p_group: g.id, p_user: m.user_id });
      if (error) throw error;
      toast(`${m.name} fue quitado del grupo`);
      renderGroup(code);
    });
  });

  let wishes = parseWishes(me?.wishlist);
  const drawWishes = () => {
    $('#my-wishes').innerHTML = wishes.length
      ? wishes.map((w, i) => `
          <li><span>${esc(w)}</span>
            <button class="icon-btn" data-wish="${i}" title="Quitar" aria-label="Quitar ${esc(w)}">${TRASH}</button></li>`).join('')
      : '<li class="empty muted small">Aún no has agregado deseos.</li>';
    app.querySelectorAll('[data-wish]').forEach((b) => b.onclick = () => {
      const next = wishes.filter((_, i) => i !== Number(b.dataset.wish));
      busy(b, () => saveWishes(next));
    });
  };
  const saveWishes = async (next) => {
    const wishlist = next.join('\n');
    if (wishlist.length > 1000) throw new Error('La lista es demasiado larga');
    const { error } = await sb.from('members').update({ wishlist })
      .eq('group_id', g.id).eq('user_id', user.id);
    if (error) throw error;
    wishes = next;
    drawWishes();
  };
  drawWishes();

  $('#wish').onsubmit = (ev) => {
    ev.preventDefault();
    const input = ev.target.elements.wish;
    const w = input.value.replace(/\s+/g, ' ').trim();
    if (!w) return;
    busy(ev.submitter, async () => {
      await saveWishes([...wishes, w]);
      input.value = '';
      input.focus();
    });
  };

  const reset = $('#reset');
  if (reset) reset.onclick = () => {
    if (!confirm('¿Deshacer el sorteo? Se borrarán todos los resultados y habrá que sortear de nuevo.')) return;
    busy(reset, async () => {
      const { error } = await sb.rpc('reset_draw', { p_group: g.id });
      if (error) throw error;
      renderGroup(code);
    });
  };

  const del = $('#del');
  if (del) del.onclick = () => {
    if (!confirm(`¿Eliminar "${g.name}" para todos?\n\nSe borra todo lo del evento: participantes, sorteo, rifas, trivias, bingos, votaciones, ruleta y concursos con sus fotos. No se puede deshacer.`)) return;
    busy(del, async () => {
      await purgePhotos(g.id).catch(() => {});
      const { error } = await sb.rpc('delete_group', { p_group: g.id });
      if (error) throw error;
      toast('Grupo eliminado');
      go('#/');
    });
  };
}

/* ---------- configuración ---------- */

// Recorta al centro y reduce la foto a 256×256 JPEG (pesa ~20 KB)
async function squareJpeg(file, size = 256) {
  const img = await new Promise((resolve, reject) => {
    const i = new Image();
    i.onload = () => resolve(i);
    i.onerror = () => reject(new Error('No se pudo leer la imagen'));
    i.src = URL.createObjectURL(file);
  });
  const side = Math.min(img.naturalWidth, img.naturalHeight);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  canvas.getContext('2d').drawImage(img,
    (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, size, size);
  URL.revokeObjectURL(img.src);
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.85));
}

async function saveProfile(changes) {
  const { data, error } = await sb.auth.updateUser({ data: changes });
  if (error) throw error;
  user = data.user;
  // Copia nombre/foto a todos tus grupos
  const memberChanges = {};
  if ('name' in changes) memberChanges.name = changes.name;
  if ('avatar_url' in changes) memberChanges.avatar_url = changes.avatar_url;
  if (Object.keys(memberChanges).length) {
    const { error: e2 } = await sb.from('members').update(memberChanges).eq('user_id', user.id);
    if (e2) throw e2;
  }
  updateHeader();
}

function renderSettings() {
  const url = myAvatar();
  app.innerHTML = `
    <a href="#/" class="link small back">← Mis grupos</a>
    <div class="page-hero"><h1>Configuración</h1></div>

    <section class="card">
      <h2>Perfil</h2>
      <div class="profile">
        <div class="profile-photo">
          ${avatar(myName(), url, 84)}
          <label class="photo-btn" title="Cambiar foto" aria-label="Cambiar foto">${CAMERA}
            <input type="file" id="photo" accept="image/*" hidden></label>
        </div>
        <div class="grow">
          <strong>${esc(myName())}</strong>
          <div class="muted small">${esc(user.email)}</div>
          ${url ? '<button class="link small" id="rm-photo">Quitar foto</button>' : '<span class="muted small">Toca la cámara para poner tu foto</span>'}
        </div>
      </div>
      <form id="name-form" class="row" style="grid-template-columns:1fr auto;margin-top:16px">
        <label>Tu nombre<input name="name" required maxlength="60" value="${esc(myName())}" autocomplete="name"></label>
        <button class="btn dark" type="submit" style="align-self:end">Guardar</button>
      </form>
    </section>

    <section class="card">
      <h2>Tema</h2>
      <div class="theme-grid">
        ${Object.entries(THEMES).map(([id, t]) => `
          <button class="theme-tile ${prefs.theme === id ? 'selected' : ''}" data-theme-id="${id}" aria-pressed="${prefs.theme === id}">
            <span class="swatch swatch-${id}" aria-hidden="true"><i></i><i></i><i></i></span>
            <strong>${t.name}</strong><span class="muted small">${t.desc}</span>
          </button>`).join('')}
      </div>
      <h2 style="margin-top:20px">Apariencia</h2>
      <div class="segmented" role="group" aria-label="Apariencia">
        ${Object.entries(MODES).map(([id, label]) => `
          <button data-mode-id="${id}" class="${prefs.mode === id ? 'selected' : ''}" aria-pressed="${prefs.mode === id}">
            ${id === 'light' ? '☀️' : id === 'dark' ? '🌙' : '🌓'} ${label}</button>`).join('')}
      </div>
      <p class="muted small" style="margin-top:8px">Automático sigue el modo claro u oscuro de tu dispositivo.</p>
      <label class="switch-row">
        <span><strong>Animaciones</strong><br><span class="muted small">Nieve, luces y regalos en movimiento</span></span>
        <input type="checkbox" id="motion" class="toggle" ${prefs.motion === 'on' ? 'checked' : ''}>
      </label>
    </section>

    <section class="card">
      <h2>Contraseña</h2>
      <form id="pass-form" class="row" style="grid-template-columns:1fr auto">
        <label>Nueva contraseña ${passwordField('password', 'new-password')}</label>
        <button class="btn dark" type="submit" style="align-self:end">Cambiar</button>
      </form>
    </section>

    <section class="center">
      <button class="btn danger" id="logout">Cerrar sesión</button>
    </section>`;

  wirePasswordToggles();

  $('#photo').onchange = (ev) => {
    const file = ev.target.files[0];
    if (!file) return;
    busy(null, async () => {
      toast('Subiendo foto…');
      const blob = await squareJpeg(file);
      const path = `${user.id}/avatar.jpg`;
      const { error } = await sb.storage.from(AVATAR_BUCKET)
        .upload(path, blob, { upsert: true, contentType: 'image/jpeg', cacheControl: '3600' });
      if (error) throw error;
      const { data } = sb.storage.from(AVATAR_BUCKET).getPublicUrl(path);
      await saveProfile({ avatar_url: `${data.publicUrl}?v=${Date.now()}` });
      toast('Foto actualizada');
      renderSettings();
    });
  };

  const rm = $('#rm-photo');
  if (rm) rm.onclick = () => busy(rm, async () => {
    await sb.storage.from(AVATAR_BUCKET).remove([`${user.id}/avatar.jpg`]);
    await saveProfile({ avatar_url: null });
    toast('Foto quitada');
    renderSettings();
  });

  $('#name-form').onsubmit = (ev) => {
    ev.preventDefault();
    const name = new FormData(ev.target).get('name').replace(/\s+/g, ' ').trim();
    if (!name) return;
    busy(ev.submitter, async () => {
      await saveProfile({ name });
      toast('Nombre actualizado en todos tus grupos');
      renderSettings();
    });
  };

  app.querySelectorAll('[data-theme-id]').forEach((b) => b.onclick = () => {
    setPrefs({ theme: b.dataset.themeId });
    renderSettings();
  });
  app.querySelectorAll('[data-mode-id]').forEach((b) => b.onclick = () => {
    setPrefs({ mode: b.dataset.modeId });
    renderSettings();
  });

  $('#motion').onchange = (ev) => setPrefs({ motion: ev.target.checked ? 'on' : 'off' }, { sync: false });

  $('#pass-form').onsubmit = (ev) => {
    ev.preventDefault();
    const password = new FormData(ev.target).get('password');
    busy(ev.submitter, async () => {
      const { error } = await sb.auth.updateUser({ password });
      if (error) throw error;
      ev.target.reset();
      toast('Contraseña cambiada');
    });
  };

  $('#logout').onclick = async () => {
    await sb.auth.signOut();
    location.hash = '#/';
  };
}

/* =========================================================
   JUEGOS PARA LA REUNIÓN: Rifa y Trivia
   ========================================================= */
const timers = new Set();
function every(ms, fn) {
  const id = setInterval(() => { if (!document.hidden) fn(); }, ms);
  timers.add(id);
  return id;
}
function stopTimers() { timers.forEach(clearInterval); timers.clear(); stopLive(); }

const shuffle = (arr) => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
};

function celebrate() {
  if (prefs.motion === 'off') return;
  const box = document.createElement('div');
  box.className = 'burst';
  box.setAttribute('aria-hidden', 'true');
  box.innerHTML = Array.from({ length: 70 }, (_, i) =>
    `<i style="left:${Math.random() * 100}%;background:${CONFETTI[i % CONFETTI.length]};animation-delay:${(Math.random() * .5).toFixed(2)}s;--dx:${Math.round((Math.random() - .5) * 240)}px;--rot:${Math.round(Math.random() * 720)}deg"></i>`).join('');
  document.body.appendChild(box);
  setTimeout(() => box.remove(), 4200);
}

async function loadGroup(code) {
  const { data: g, error } = await sb.from('groups').select('*').eq('code', code).maybeSingle();
  if (error) throw error;
  if (!g) { location.replace('#/g/' + code); return null; }
  rememberKind(g.code, g.kind);
  setScene(g.kind);
  return g;
}

const packPool = (id) => PACKS[id].cats.flatMap((c) => BANK[c]);

const gameHero = (icon, title, text) => `
  <div class="page-hero game-hero">
    <span class="game-ico" aria-hidden="true">${icon}</span>
    <h1>${title}</h1>
    <p class="hero-muted">${text}</p>
  </div>`;

/* ---------- RIFA ---------- */
async function renderRaffle(code) {
  const page = await gamePage(code, 'rifa');
  if (!page) return;
  const { g, isOwner } = page;

  app.innerHTML = `
    <a href="#/g/${esc(code)}" class="link small back">← ${esc(g.name)}</a>
    ${gameHero('🎟️', 'Rifa', isOwner
      ? 'Crea la rifa, cada quien escoge su número y tú haces el sorteo frente a todos.'
      : 'Escoge tu número de la suerte y espera el sorteo.')}
    ${isOwner ? `
      <section class="card">
        <details id="new-raffle-box">
          <summary><h2>➕ Nueva rifa</h2></summary>
          <form id="new-raffle" class="stack">
            <label>¿Qué se rifa?<input name="prize" required maxlength="80" placeholder="Ej: Ancheta navideña"></label>
            <div class="row">
              <label>Números del 1 al…<input name="max" type="number" inputmode="numeric" min="10" max="500" value="50" required></label>
              <label>Números por persona<input name="per" type="number" inputmode="numeric" min="1" max="10" value="1" required></label>
            </div>
            <button class="btn primary block" type="submit">Crear rifa</button>
          </form>
        </details>
      </section>` : ''}
    <div id="raffles"><p class="loading">Cargando…</p></div>`;

  const list = $('#raffles');
  const guestMode = new Set();
  const openHolders = new Set();
  const prevStatus = {};
  const editing = new Set();
  let lastKey = '';
  let current = { raffles: [], tickets: [] };

  const load = async () => {
    const { data: raffles, error } = await sb.from('raffles').select('*')
      .eq('group_id', g.id).order('created_at', { ascending: false });
    if (error) throw error;
    let tickets = [];
    if (raffles.length) {
      const res = await sb.from('raffle_tickets').select('raffle_id, number, user_id, name')
        .in('raffle_id', raffles.map((r) => r.id));
      if (res.error) throw res.error;
      tickets = res.data;
    }
    const key = JSON.stringify([raffles, tickets]);
    if (key === lastKey || editing.size) return;
    lastKey = key;
    const fresh = raffles.filter((r) => r.status === 'done' && prevStatus[r.id] === 'open');
    raffles.forEach((r) => { prevStatus[r.id] = r.status; });
    current = { raffles, tickets };
    paint(fresh);
  };

  const card = (r) => {
    const ts = current.tickets.filter((t) => t.raffle_id === r.id).sort((a, b) => a.number - b.number);
    const byNum = new Map(ts.map((t) => [t.number, t]));
    const mine = ts.filter((t) => t.user_id === user.id);
    const open = r.status === 'open';
    const canPick = open && mine.length < r.per_person;
    const guest = guestMode.has(r.id);
    const nums = Array.from({ length: r.max_number }, (_, i) => {
      const n = i + 1, t = byNum.get(n);
      const cls = t ? (t.user_id === user.id ? 'mine' : 'taken') : 'free';
      return `<button class="num ${cls} ${r.winner_number === n ? 'win' : ''}" data-n="${n}" data-r="${r.id}"
        title="${t ? esc(t.name) : 'Libre'}" aria-label="Número ${n}: ${t ? esc(t.name) : 'libre'}">${n}</button>`;
    }).join('');
    return `
      <section class="card raffle" data-raffle="${r.id}">
        <div class="raffle-head">
          <div>
            <h2>🎁 ${esc(r.prize)}</h2>
            <p class="muted small">${ts.length} de ${r.max_number} números tomados ·
              ${r.per_person === 1 ? '1 número por persona' : `hasta ${r.per_person} por persona`}</p>
          </div>
          ${open ? '<span class="badge live">Abierta</span>' : '<span class="badge">Sorteada</span>'}
        </div>
        ${editing.has(r.id) ? `
          <form class="stack raffle-edit" data-raffle-form="${r.id}">
            <label>¿Qué se rifa?<input name="prize" required maxlength="80" value="${esc(r.prize)}"></label>
            <div class="row">
              <label>Números del 1 al…<input name="max" type="number" inputmode="numeric" min="10" max="500" value="${r.max_number}" required></label>
              <label>Números por persona<input name="per" type="number" inputmode="numeric" min="1" max="10" value="${r.per_person}" required></label>
            </div>
            <div class="actions">
              <button class="btn primary" type="submit">Guardar</button>
              <button class="btn" type="button" data-cancel-edit="${r.id}">Cancelar</button>
            </div>
          </form>` : ''}
        ${!open ? `
          <div class="winner" data-winner>
            <div class="muted small">Número ganador</div>
            <div class="win-num">${r.winner_number}</div>
            <div class="win-name">🏆 ${esc(r.winner_name)}</div>
          </div>` : ''}
        ${open ? `
          <div class="my-nums">${mine.length
            ? `Tus números: ${mine.map((t) => `<b class="ticket">${t.number}</b>`).join(' ')}`
            : '<span class="muted">Aún no tienes número</span>'}</div>
          ${canPick && !guest ? `
            <button class="btn primary block" data-random="${r.id}">🎲 Dame un número al azar</button>
            <p class="muted small center" style="margin:8px 0 0">…o toca un número libre</p>` : ''}
          ${isOwner ? `<label class="check"><input type="checkbox" data-guest="${r.id}" ${guest ? 'checked' : ''}>
            Anotar números para invitados sin cuenta</label>` : ''}
          ${guest ? '<p class="muted small">Toca un número libre y escribe el nombre del invitado.</p>' : ''}` : ''}
        <div class="num-grid ${open ? '' : 'closed'}">${nums}</div>
        ${ts.length ? `
          <details class="holders" data-holders="${r.id}" ${openHolders.has(r.id) ? 'open' : ''}>
            <summary>Ver quién tiene cada número (${ts.length})</summary>
            <ul>${ts.map((t) => `<li><b>${t.number}</b> ${esc(t.name)}${t.user_id ? '' : ' <span class="muted small">(invitado)</span>'}</li>`).join('')}</ul>
          </details>` : ''}
        ${isOwner ? `
          <div class="actions raffle-actions">
            ${open
              ? `<button class="btn primary" data-draw="${r.id}" ${ts.length ? '' : 'disabled'}>Sortear 🎉</button>
                 <button class="btn" data-edit-raffle="${r.id}">✏️ Editar</button>`
              : `<button class="btn" data-reopen="${r.id}">Volver a sortear</button>`}
            <button class="btn danger" data-del-raffle="${r.id}">Eliminar</button>
          </div>` : ''}
      </section>`;
  };

  const paint = (fresh = []) => {
    const { raffles } = current;
    list.innerHTML = raffles.length ? raffles.map(card).join('') : `
      <section class="card center">
        <p class="muted">${isOwner ? 'Aún no hay rifas. Crea la primera arriba 👆' : 'Todavía no hay rifas. Cuando el organizador cree una, aparecerá aquí.'}</p>
      </section>`;
    if (isOwner && !raffles.length) $('#new-raffle-box').open = true;
    fresh.forEach((r) => {
      const el = list.querySelector(`[data-raffle="${r.id}"] [data-winner]`);
      const pool = current.tickets.filter((t) => t.raffle_id === r.id).map((t) => t.number);
      if (el) spinWinner(el, pool, r.winner_number);
    });
  };

  const rpc = async (fn, args, msg) => {
    const { data, error } = await sb.rpc(fn, args);
    if (error) throw error;
    if (msg) toast(typeof msg === 'function' ? msg(data) : msg);
    ping();
    await load();
    return data;
  };
  const find = (id) => current.raffles.find((r) => r.id === id);

  list.onchange = (ev) => {
    const t = ev.target;
    if (t.dataset.guest) {
      if (t.checked) guestMode.add(t.dataset.guest); else guestMode.delete(t.dataset.guest);
      paint();
    }
  };
  list.addEventListener('toggle', (ev) => {
    const d = ev.target;
    if (d.dataset?.holders) { if (d.open) openHolders.add(d.dataset.holders); else openHolders.delete(d.dataset.holders); }
  }, true);

  list.onclick = (ev) => {
    const b = ev.target.closest('button');
    if (!b) return;
    if (b.dataset.random) {
      return busy(b, () => rpc('pick_number', { p_raffle: b.dataset.random, p_number: null },
        (n) => `¡Tu número es el ${n}! 🍀`));
    }
    if (b.dataset.n) {
      const r = find(b.dataset.r);
      if (!r || r.status !== 'open') return;
      const n = Number(b.dataset.n);
      const t = current.tickets.find((x) => x.raffle_id === r.id && x.number === n);
      if (!t) {
        if (guestMode.has(r.id)) {
          const name = prompt(`Nombre de quien se queda con el número ${n}:`);
          if (!name || !name.trim()) return;
          return busy(b, () => rpc('assign_guest_number', { p_raffle: r.id, p_number: n, p_name: name.trim() },
            `Número ${n} para ${name.trim()}`));
        }
        const mine = current.tickets.filter((x) => x.raffle_id === r.id && x.user_id === user.id).length;
        if (mine >= r.per_person) return toast(r.per_person === 1
          ? 'Ya tienes tu número. Toca el tuyo si quieres cambiarlo.'
          : `Ya tienes tus ${r.per_person} números.`);
        return busy(b, () => rpc('pick_number', { p_raffle: r.id, p_number: n }, `¡El ${n} es tuyo! 🍀`));
      }
      if (t.user_id === user.id) {
        if (!confirm(`¿Soltar el número ${n}? Otra persona podrá tomarlo.`)) return;
        return busy(b, () => rpc('release_number', { p_raffle: r.id, p_number: n }, `Soltaste el ${n}`));
      }
      if (isOwner) {
        if (!confirm(`El número ${n} es de ${t.name}. ¿Quitárselo para dejarlo libre?`)) return;
        return busy(b, () => rpc('release_number', { p_raffle: r.id, p_number: n }, `El ${n} quedó libre`));
      }
      return toast(`El ${n} ya es de ${t.name}`);
    }
    if (b.dataset.draw) {
      const r = find(b.dataset.draw);
      const count = current.tickets.filter((t) => t.raffle_id === r.id).length;
      if (!confirm(`¿Sortear "${r.prize}" entre ${count} ${count === 1 ? 'número' : 'números'}?`)) return;
      return busy(b, () => rpc('draw_raffle', { p_raffle: r.id }));
    }
    if (b.dataset.editRaffle) { editing.add(b.dataset.editRaffle); paint(); return; }
    if (b.dataset.cancelEdit) { editing.delete(b.dataset.cancelEdit); lastKey = ''; paint(); load().catch(() => {}); return; }
    if (b.dataset.reopen) {
      if (!confirm('¿Volver a sortear? Se borra el ganador y se conservan los números de todos.')) return;
      return busy(b, () => rpc('reopen_raffle', { p_raffle: b.dataset.reopen }, 'Rifa abierta otra vez'));
    }
    if (b.dataset.delRaffle) {
      const r = find(b.dataset.delRaffle);
      if (!confirm(`¿Eliminar la rifa "${r.prize}" y todos sus números? No se puede deshacer.`)) return;
      return busy(b, () => rpc('delete_raffle', { p_raffle: r.id }, 'Rifa eliminada'));
    }
  };

  list.onsubmit = (ev) => {
    const f = ev.target.closest('[data-raffle-form]');
    if (!f) return;
    ev.preventDefault();
    const rid = f.dataset.raffleForm;
    busy(ev.submitter, async () => {
      const { error } = await sb.rpc('update_raffle', { p_raffle: rid, p_prize: f.elements.prize.value.trim(),
        p_max: Number(f.elements.max.value), p_per: Number(f.elements.per.value) });
      if (error) throw error;
      editing.delete(rid); lastKey = '';
      toast('Rifa actualizada'); ping(); await load();
    });
  };

  const form = $('#new-raffle');
  if (form) form.onsubmit = (ev) => {
    ev.preventDefault();
    const f = Object.fromEntries(new FormData(form));
    busy(ev.submitter, async () => {
      await rpc('create_raffle', { p_group: g.id, p_prize: f.prize.trim(), p_max: Number(f.max), p_per: Number(f.per) },
        '¡Rifa creada! Comparte el evento para que escojan su número.');
      form.reset();
      $('#new-raffle-box').open = false;
    });
  };

  await load();
  const reload = serial(load);
  goLive(g.id, reload);
  every(5000, reload);
}

// Animación de tómbola: pasan números al azar y se detiene en el ganador
function spinWinner(el, pool, final) {
  const num = el.querySelector('.win-num'), name = el.querySelector('.win-name');
  if (prefs.motion === 'off' || pool.length < 2) { el.classList.add('landed'); celebrate(); return; }
  name.style.visibility = 'hidden';
  el.classList.add('spinning');
  el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  let delay = 50, t = 0;
  const step = () => {
    num.textContent = pool[Math.floor(Math.random() * pool.length)];
    t += delay; delay *= 1.11;
    if (t < 3200) setTimeout(step, delay);
    else {
      num.textContent = final;
      name.style.visibility = '';
      el.classList.remove('spinning');
      el.classList.add('landed');
      celebrate();
    }
  };
  step();
}

/* ---------- TRIVIA: lista y creación ---------- */
async function renderTriviaHome(code) {
  const page = await gamePage(code, 'trivia');
  if (!page) return;
  const { g, isOwner } = page;
  const { data: trivias, error } = await sb.from('trivias').select('*')
    .eq('group_id', g.id).order('created_at', { ascending: false });
  if (error) throw error;

  const statusText = (t) => ({
    lobby: '⏳ Esperando para empezar', question: `🔴 En juego · pregunta ${t.current + 1}`,
    reveal: `🔴 En juego · pregunta ${t.current + 1}`, finished: '🏁 Terminada',
  }[t.status]);
  const custom = [];

  app.innerHTML = `
    <a href="#/g/${esc(code)}" class="link small back">← ${esc(g.name)}</a>
    ${gameHero('🧠', 'Trivia', 'Preguntas en vivo: todos responden desde su celular. Acertar rápido da más puntos.')}
    ${trivias.length ? trivias.map((t) => `
      <a class="card trivia-item" href="#/g/${esc(code)}/trivia/${t.id}">
        <span><strong>${esc(t.title)}</strong><span class="muted small">${statusText(t)}</span></span>
        <span class="btn ${t.status === 'finished' ? '' : 'primary'}">${t.status === 'finished' ? 'Ver resultados' : 'Entrar ▶'}</span>
      </a>`).join('') : `
      <section class="card center"><p class="muted">${isOwner ? 'Aún no hay trivias. Crea una abajo 👇' : 'Todavía no hay trivias. Cuando el organizador cree una, aparecerá aquí.'}</p></section>`}
    ${isOwner ? `
      <section class="card">
        <h2>➕ Nueva trivia</h2>
        <p class="muted small">Escoge una trivia lista: las preguntas ya vienen cargadas, solo ajusta el tiempo.</p>
        <form id="new-trivia" class="stack">
          <div class="pack-grid">
            ${Object.entries(PACKS).map(([id, p]) => `
              <label class="pack"><input type="radio" name="pack" value="${id}" ${id === 'navidad' ? 'checked' : ''}>
                <span class="pk-ico" aria-hidden="true">${p.icon}</span><strong>${p.title}</strong>
                <small class="muted">${p.cats.length ? `${packPool(id).length} preguntas` : 'Escríbelas tú'}</small></label>`).join('')}
          </div>
          <div class="row" id="pack-settings">
            <label id="count-field">Cantidad de preguntas
              <select name="count"></select></label>
            <label>Tiempo por pregunta
              <select name="seconds">
                ${[10, 15, 20, 30, 45].map((n) => `<option value="${n}" ${n === 20 ? 'selected' : ''}>${n} segundos</option>`).join('')}
              </select></label>
          </div>
          <details class="custom-q">
            <summary>⚙️ Más opciones: nombre y preguntas de la familia <span class="muted small" id="custom-count"></span></summary>
            <label style="margin-bottom:12px">Nombre de la trivia<input name="title" required maxlength="80" value="${PACKS.navidad.title}"></label>
            <p class="muted small">Agrega preguntas propias, ej: "¿Quién de la familia se casó primero?" Escribe de 2 a 4 opciones y marca la correcta.</p>
            <ol id="custom-list" class="custom-list"></ol>
            <div class="stack" id="custom-form">
              <input id="cq" maxlength="200" placeholder="Pregunta">
              ${[0, 1, 2, 3].map((i) => `
                <label class="opt-input"><input type="radio" name="cq-ok" value="${i}" ${i === 0 ? 'checked' : ''} aria-label="Opción ${i + 1} es la correcta">
                  <input id="co${i}" maxlength="80" placeholder="Opción ${i + 1}${i > 1 ? ' (opcional)' : ''}"></label>`).join('')}
              <p class="muted small" style="margin:0">Marca con el círculo la respuesta correcta.</p>
              <button class="btn" type="button" id="add-cq">Agregar pregunta</button>
            </div>
          </details>
          <button class="btn primary block" type="submit">Crear trivia</button>
        </form>
      </section>` : ''}`;

  if (!isOwner) return;
  const form = $('#new-trivia');
  let titleEdited = false;
  form.elements.title.oninput = () => { titleEdited = true; };
  const syncPack = () => {
    const id = form.elements.pack.value;
    const pool = packPool(id).length;
    const prev = form.elements.count.value || '10';
    const opts = [5, 10, 15, 20].filter((n) => n < pool);
    form.elements.count.innerHTML = opts.map((n) => `<option value="${n}">${n}</option>`).join('')
      + `<option value="all">Todas (${Math.min(pool, 50)})</option>`;
    form.elements.count.value = [...form.elements.count.options].some((o) => o.value === prev) ? prev : (opts.includes(10) ? '10' : 'all');
    $('#count-field').style.display = pool ? '' : 'none';
    if (!titleEdited) form.elements.title.value = PACKS[id].title;
    if (!pool) form.querySelector('.custom-q').open = true;
  };
  form.querySelectorAll('[name="pack"]').forEach((r) => { r.onchange = syncPack; });
  syncPack();

  const drawCustom = () => {
    $('#custom-list').innerHTML = custom.map((q, i) => `
      <li><span>${esc(q.q)} <span class="muted small">→ ${esc(q.options[q.correct])}</span></span>
        <button type="button" class="icon-btn" data-del-cq="${i}" aria-label="Quitar pregunta">${TRASH}</button></li>`).join('');
    $('#custom-count').textContent = custom.length ? `(${custom.length})` : '';
    app.querySelectorAll('[data-del-cq]').forEach((b) => b.onclick = () => { custom.splice(Number(b.dataset.delCq), 1); drawCustom(); });
  };
  $('#add-cq').onclick = () => {
    const q = $('#cq').value.trim();
    const raw = [0, 1, 2, 3].map((i) => $('#co' + i).value.trim());
    const ok = Number(app.querySelector('[name="cq-ok"]:checked').value);
    if (!q) return toast('Escribe la pregunta', true);
    if (!raw[ok]) return toast('La opción marcada como correcta está vacía', true);
    const options = raw.filter(Boolean);
    if (options.length < 2) return toast('Escribe al menos 2 opciones', true);
    custom.push({ q, options, correct: options.indexOf(raw[ok]) });
    $('#cq').value = ''; [0, 1, 2, 3].forEach((i) => { $('#co' + i).value = ''; });
    app.querySelector('[name="cq-ok"][value="0"]').checked = true;
    drawCustom();
    $('#cq').focus();
  };

  form.onsubmit = (ev) => {
    ev.preventDefault();
    const pack = form.elements.pack.value;
    const pool = packPool(pack);
    const count = form.elements.count.value === 'all' ? 50 : Number(form.elements.count.value);
    busy(ev.submitter, async () => {
      if (!pool.length && !custom.length) throw new Error('Agrega al menos una pregunta en "Más opciones"');
      const fromBank = bankQuestions(pack, Math.max(0, Math.min(count, 50 - custom.length)));
      const questions = shuffle([...fromBank, ...custom]);
      if (!questions.length) throw new Error('Agrega al menos una pregunta');
      const { data: id, error: e } = await sb.rpc('create_trivia', {
        p_group: g.id, p_title: form.elements.title.value.trim() || PACKS[pack].title,
        p_seconds: Number(form.elements.seconds.value), p_questions: questions,
      });
      if (e) throw e;
      toast(`Trivia creada con ${questions.length} preguntas`);
      ping();
      go(`#/g/${code}/trivia/${id}`);
    });
  };
}

/* ---------- TRIVIA: el juego en vivo ---------- */
async function renderTriviaGame(code, id) {
  const page = await gamePage(code, 'trivia');
  if (!page) return;
  const { g, isOwner } = page;
  app.innerHTML = `
    <a href="#/g/${esc(code)}/trivia" class="link small back">← Trivias</a>
    <div id="tv"><p class="loading">Cargando…</p></div>
    ${isOwner ? '<div id="admin" hidden></div>' : ''}`;
  const tv = $('#tv');
  let st = null, key = '', skew = 0, autoSent = -1, celebrated = '';

  const timeLeft = () => st?.started_at
    ? st.seconds - (Date.now() - skew - Date.parse(st.started_at)) / 1000 : 0;

  const load = async () => {
    const { data, error } = await sb.rpc('trivia_state', { p_trivia: id });
    if (error) throw error;
    st = data;
    skew = Date.now() - Date.parse(st.now);
    const shown = st.status === 'reveal' || st.status === 'finished';
    const k = JSON.stringify([st.status, st.current, st.answered, st.my_choice, st.players, shown ? st.scores : 0, st.title, st.total, st.seconds]);
    if (k !== key) { key = k; paint(); }
    autoReveal();
  };

  const control = (action) => sb.rpc('trivia_control', { p_trivia: id, p_action: action })
    .then(({ error }) => { if (error) throw error; ping(); return load(); });

  // El celular del organizador revela solo cuando se acaba el tiempo o todos respondieron
  const autoReveal = () => {
    if (!st?.is_owner || st.status !== 'question' || autoSent === st.current) return;
    if (timeLeft() <= 0 || st.answered >= st.players) {
      autoSent = st.current;
      control('reveal').catch(() => { autoSent = -1; });
    }
  };

  const board = (limit) => `
    <ol class="board">
      ${st.scores.slice(0, limit).map((s, i) => `
        <li class="${s.me ? 'me' : ''}"><span class="pos">${i + 1}</span>${avatar(s.name, s.avatar_url, 30)}
          <span class="nm">${esc(s.name)}${s.me ? ' <span class="muted small">(tú)</span>' : ''}</span><b>${s.points}</b></li>`).join('')}
    </ol>`;

  const options = (reveal) => `
    <div class="tv-opts">
      ${st.options.map((o, i) => {
        const cls = reveal
          ? (i === st.correct ? 'right' : st.my_choice === i ? 'wrong' : 'dim')
          : (st.my_choice === i ? 'chosen' : '');
        return `<button class="opt opt-${i} ${cls}" data-opt="${i}" ${reveal || st.my_choice != null ? 'disabled' : ''}>
          <b>${'ABCD'[i]}</b><span>${esc(o)}</span>
          ${reveal ? `<em>${st.counts?.[i] ?? 0}</em>` : ''}</button>`;
      }).join('')}
    </div>`;

  const paint = () => {
    const owner = st.is_owner;
    const last = st.current + 1 >= st.total;
    const admin = $('#admin');
    if (admin) {
      const show = st.status === 'lobby';
      if (show && admin.hidden) drawAdmin().catch((e) => toast(errMsg(e), true));
      admin.hidden = !show;
    }
    if (st.status === 'lobby') {
      tv.innerHTML = `
        <section class="card center tv-lobby">
          <div class="tv-big" aria-hidden="true">🧠</div>
          <h1>${esc(st.title)}</h1>
          <p class="muted">${st.total} ${st.total === 1 ? 'pregunta' : 'preguntas'} · ${st.seconds} segundos cada una</p>
          <p>${owner
            ? 'Pide a todos que abran esta trivia en su celular. Cuando estén listos, empieza.'
            : 'Esperando a que el organizador empiece…'}</p>
          ${owner ? '<button class="btn primary block" data-act="next">Empezar ▶</button>'
            : '<div class="dots" aria-hidden="true"><i></i><i></i><i></i></div>'}
        </section>`;
    } else if (st.status === 'question') {
      const late = timeLeft() <= 0;
      tv.innerHTML = `
        <section class="card tv-q">
          <div class="tv-top"><span class="muted small">Pregunta ${st.current + 1} de ${st.total}</span><span class="tsec"></span></div>
          <div class="tbar"><i></i></div>
          <h2 class="tv-question">${esc(st.question)}</h2>
          ${options(false)}
          <p class="center tv-status">${st.my_choice != null ? '✓ Respuesta enviada. Esperando a los demás…' : late ? '⏰ Se acabó el tiempo' : ''}</p>
          ${owner ? `
            <div class="tv-host">
              <span class="muted small">${st.answered} de ${st.players} respondieron</span>
              <button class="btn" data-act="reveal">Mostrar respuesta</button>
            </div>` : ''}
        </section>`;
      tick();
    } else if (st.status === 'reveal') {
      const ok = st.my_choice != null && st.my_choice === st.correct;
      const tag = `${st.current}`;
      if (ok && celebrated !== tag) { celebrated = tag; celebrate(); }
      tv.innerHTML = `
        <section class="card tv-q">
          <div class="tv-top"><span class="muted small">Pregunta ${st.current + 1} de ${st.total}</span></div>
          <h2 class="tv-question">${esc(st.question)}</h2>
          ${options(true)}
          <div class="tv-result ${ok ? 'ok' : 'ko'}">${st.my_choice == null
            ? (owner ? `Respuesta: <b>${esc(st.options[st.correct])}</b>` : '😴 No alcanzaste a responder')
            : ok ? `🎉 ¡Correcto! <b>+${st.my_points}</b> puntos` : '😅 Incorrecto'}</div>
        </section>
        <section class="card">
          <h2>🏆 Tabla de posiciones</h2>
          ${board(5)}
          ${owner ? `<button class="btn primary block" data-act="next">${last ? 'Ver resultados finales 🏆' : 'Siguiente pregunta ▶'}</button>
              <button class="link small stop-link" data-act="restart">⏹ Detener y volver al inicio (para editar preguntas)</button>`
            : '<p class="muted small center">El organizador pasará a la siguiente pregunta…</p>'}
        </section>`;
    } else {
      if (celebrated !== 'end') { celebrated = 'end'; celebrate(); }
      const top = st.scores.slice(0, 3);
      const order = [1, 0, 2].filter((i) => top[i]);
      tv.innerHTML = `
        <section class="card center">
          <h1>🏁 ${esc(st.title)}</h1>
          <p class="muted">¡Terminó la trivia! Estos son los ganadores:</p>
          <div class="podium">
            ${order.map((i) => `
              <div class="place p${i + 1}">
                <span class="medal">${['🥇', '🥈', '🥉'][i]}</span>
                ${avatar(top[i].name, top[i].avatar_url, i === 0 ? 64 : 48)}
                <strong>${esc(top[i].name)}</strong>
                <span class="muted small">${top[i].points} pts · ${top[i].correct} ✓</span>
                <div class="step"></div>
              </div>`).join('')}
          </div>
        </section>
        <section class="card">
          <h2>Resultados</h2>
          ${board(100)}
          ${st.is_owner ? `
            <div class="actions" style="margin-top:14px">
              <button class="btn" data-act="restart">Jugar de nuevo</button>
              <button class="btn danger" data-act="delete">Eliminar trivia</button>
            </div>` : ''}
        </section>`;
    }
  };

  // Barra de tiempo
  const tick = () => {
    if (st?.status !== 'question') return;
    const left = Math.max(0, timeLeft());
    const sec = tv.querySelector('.tsec'), bar = tv.querySelector('.tbar i');
    if (sec) sec.textContent = Math.ceil(left);
    if (bar) { bar.style.width = `${(left / st.seconds) * 100}%`; bar.classList.toggle('low', left <= 5); }
    if (left <= 0 && st.my_choice == null) {
      tv.querySelectorAll('.opt').forEach((b) => { b.disabled = true; });
      const s = tv.querySelector('.tv-status');
      if (s && !s.textContent) s.textContent = '⏰ Se acabó el tiempo';
    }
    autoReveal();
  };

  tv.onclick = (ev) => {
    const b = ev.target.closest('button');
    if (!b) return;
    if (b.dataset.opt != null && st.status === 'question' && st.my_choice == null) {
      const choice = Number(b.dataset.opt);
      st.my_choice = choice;
      paint();
      sb.rpc('answer_trivia', { p_trivia: id, p_choice: choice }).then(({ error }) => {
        if (error) { toast(errMsg(error), true); }
        ping();
        load().catch(() => {});
      });
      return;
    }
    const act = b.dataset.act;
    if (!act) return;
    if (act === 'restart' && !confirm('¿Jugar de nuevo? Se borran los puntajes de esta trivia.')) return;
    if (act === 'delete') {
      if (!confirm('¿Eliminar esta trivia y sus resultados? No se puede deshacer.')) return;
      return busy(b, async () => {
        const { error } = await sb.rpc('delete_trivia', { p_trivia: id });
        if (error) throw error;
        toast('Trivia eliminada');
        go(`#/g/${code}/trivia`);
      });
    }
    if (act === 'next') autoSent = -1;
    busy(b, () => control(act));
  };

  // Editor de preguntas (solo el organizador, antes de empezar)
  const drawAdmin = async () => {
    const admin = $('#admin');
    if (!admin) return;
    const { data: qs, error } = await sb.rpc('trivia_questions_admin', { p_trivia: id });
    if (error) throw error;
    const wasOpen = admin.querySelector('details')?.open;
    const ownOpen = admin.querySelector('.custom-q')?.open;
    admin.innerHTML = `
      <section class="card">
        <details ${wasOpen ? 'open' : ''}>
          <summary><h2>✏️ Editar trivia (${qs.length} ${qs.length === 1 ? 'pregunta' : 'preguntas'})</h2></summary>
          <form id="tr-meta" class="row3">
            <label>Nombre<input name="title" required maxlength="80" value="${esc(st.title)}"></label>
            <label>Tiempo<select name="seconds">${[10, 15, 20, 30, 45].map((n) => `<option value="${n}" ${n === st.seconds ? 'selected' : ''}>${n} s</option>`).join('')}</select></label>
            <button class="btn dark" type="submit">Guardar</button>
          </form>
          <ol class="q-list">
            ${qs.map((q) => `
              <li><div><strong>${esc(q.q)}</strong><span class="muted small">✓ ${esc(q.options[q.correct])}</span></div>
                <button type="button" class="icon-btn" data-del-q="${q.idx}" aria-label="Quitar pregunta">${TRASH}</button></li>`).join('')}
          </ol>
          <form id="tr-bank" class="row3">
            <label>Agregar preguntas listas de
              <select name="pack">${Object.entries(PACKS).filter(([, p]) => p.cats.length).map(([k, p]) => `<option value="${k}">${p.icon} ${p.title}</option>`).join('')}</select></label>
            <label>Cuántas<select name="count">${[1, 3, 5, 10].map((n) => `<option value="${n}">${n}</option>`).join('')}</select></label>
            <button class="btn" type="submit">Agregar</button>
          </form>
          <details class="custom-q" style="margin-top:12px" ${ownOpen ? 'open' : ''}>
            <summary>✍️ Escribir una pregunta propia</summary>
            <form id="tr-own" class="stack">
              <input name="q" maxlength="200" placeholder="Pregunta" required>
              ${[0, 1, 2, 3].map((i) => `
                <label class="opt-input"><input type="radio" name="ok" value="${i}" ${i === 0 ? 'checked' : ''} aria-label="Opción ${i + 1} es la correcta">
                  <input name="o${i}" maxlength="80" placeholder="Opción ${i + 1}${i > 1 ? ' (opcional)' : ''}"></label>`).join('')}
              <p class="muted small" style="margin:0">Marca con el círculo la respuesta correcta.</p>
              <button class="btn" type="submit">Agregar pregunta</button>
            </form>
          </details>
        </details>
      </section>`;
    const after = async (msg) => { toast(msg); ping(); key = ''; await load(); await drawAdmin(); };
    admin.querySelectorAll('[data-del-q]').forEach((b) => b.onclick = () => busy(b, async () => {
      const { error: e } = await sb.rpc('trivia_remove_question', { p_trivia: id, p_idx: Number(b.dataset.delQ) });
      if (e) throw e;
      await after('Pregunta quitada');
    }));
    $('#tr-meta').onsubmit = (ev) => {
      ev.preventDefault();
      const f = ev.target;
      busy(ev.submitter, async () => {
        const { error: e } = await sb.rpc('trivia_update', { p_trivia: id, p_title: f.elements.title.value.trim(), p_seconds: Number(f.elements.seconds.value) });
        if (e) throw e;
        await after('Trivia actualizada');
      });
    };
    $('#tr-bank').onsubmit = (ev) => {
      ev.preventDefault();
      const f = ev.target;
      busy(ev.submitter, async () => {
        const have = new Set(qs.map((q) => q.q));
        const pool = shuffle(packPool(f.elements.pack.value).filter(([q]) => !have.has(q)));
        if (!pool.length) throw new Error('Ya están todas las preguntas de ese tema');
        const add = pool.slice(0, Number(f.elements.count.value)).map(([q, ok, ...bad]) => {
          const options = shuffle([ok, ...bad]);
          return { q, options, correct: options.indexOf(ok) };
        });
        const { error: e } = await sb.rpc('trivia_add_questions', { p_trivia: id, p_questions: add });
        if (e) throw e;
        await after(`${add.length} ${add.length === 1 ? 'pregunta agregada' : 'preguntas agregadas'}`);
      });
    };
    $('#tr-own').onsubmit = (ev) => {
      ev.preventDefault();
      const f = ev.target;
      const raw = [0, 1, 2, 3].map((i) => f.elements['o' + i].value.trim());
      const ok = Number(f.querySelector('[name="ok"]:checked').value);
      if (!raw[ok]) return toast('La opción marcada como correcta está vacía', true);
      const options = raw.filter(Boolean);
      if (options.length < 2) return toast('Escribe al menos 2 opciones', true);
      busy(ev.submitter, async () => {
        const { error: e } = await sb.rpc('trivia_add_questions', { p_trivia: id,
          p_questions: [{ q: f.elements.q.value.trim(), options, correct: options.indexOf(raw[ok]) }] });
        if (e) throw e;
        await after('Pregunta agregada');
      });
    };
  };

  await load();
  goLive(g.id, serial(load));
  every(3000, () => load().catch(() => {}));
  every(200, tick);
}

/* =========================================================
   JUEGOS POR EVENTO: registro, precarga y tiempo real
   ========================================================= */
const GAMES = {
  rifa: { icon: '🎟️', name: 'Rifa', desc: 'Escoge tu número y espera el sorteo' },
  trivia: { icon: '🧠', name: 'Trivia', desc: 'Preguntas en vivo con puntaje' },
  bingo: { icon: '🎱', name: 'Bingo', desc: 'Tu cartón en el celular, balotas en vivo' },
  votos: { icon: '🗳️', name: '¿Quién es más probable?', desc: 'Votación secreta entre todos' },
  ruleta: { icon: '🎡', name: 'Ruleta de retos', desc: '¿A quién le toca y qué reto?' },
  concurso: { icon: '🏆', name: 'Concursos', desc: 'Suban su foto y voten por la mejor' },
};
const GAME_TABLE = {
  rifa: 'raffles', trivia: 'trivias', bingo: 'bingo_games', votos: 'vote_games', ruleta: 'roulette_games', concurso: 'contests',
};
const groupGames = (g) => (Array.isArray(g?.games) && g.games.length ? g.games : Object.keys(GAMES))
  .filter((k) => GAMES[k]).sort((a, b) => Object.keys(GAMES).indexOf(a) - Object.keys(GAMES).indexOf(b));

function gamesFields(selected = Object.keys(GAMES)) {
  return `
    <div class="field-label">Juegos del evento <span class="muted small">(mínimo 1; vienen listos y los puedes editar)</span></div>
    <div class="games-pick">
      ${Object.entries(GAMES).map(([id, x]) => `
        <label class="cat"><input type="checkbox" name="games" value="${id}" ${selected.includes(id) ? 'checked' : ''}>
          <span>${x.icon} ${x.name}</span></label>`).join('')}
    </div>`;
}
function readGames(form) {
  const games = [...form.querySelectorAll('[name="games"]:checked')].map((c) => c.value);
  if (!games.length) throw new Error('Escoge al menos un juego para el evento');
  return games;
}

// Preguntas al azar de una trivia lista, con las opciones mezcladas
function bankQuestions(pack, count) {
  return shuffle(packPool(pack)).slice(0, count).map(([q, ok, ...bad]) => {
    const options = shuffle([ok, ...bad]);
    return { q, options, correct: options.indexOf(ok) };
  });
}

// Cada juego asignado viene preparado: si aún no tiene contenido, se crea con lo precargado
const DEFAULT_GAME = {
  rifa: (g) => sb.rpc('create_raffle', { p_group: g.id, p_prize: 'Premio sorpresa 🎁', p_max: 50, p_per: 1 }),
  trivia: (g) => sb.rpc('create_trivia', { p_group: g.id, p_title: 'Trivia navideña', p_seconds: 20, p_questions: bankQuestions('navidad', 10) }),
  bingo: (g) => sb.rpc('create_bingo', { p_group: g.id, p_title: 'Bingo navideño', p_mode: 'words', p_words: BINGO_WORDS, p_rule: 'line' }),
  votos: (g) => sb.rpc('create_vote_game', { p_group: g.id, p_title: '¿Quién es más probable…?', p_prompts: VOTE_PROMPTS }),
  ruleta: (g) => sb.rpc('create_roulette', { p_group: g.id, p_title: 'Ruleta de retos', p_challenges: CHALLENGES }),
  concurso: (g) => sb.rpc('create_contest', { p_group: g.id, p_title: CONTEST_IDEAS[0] }),
};
const prepared = new Set();
async function ensureDefaults(g, keys = groupGames(g)) {
  await Promise.all(keys.map(async (k) => {
    if (prepared.has(g.id + k)) return;
    const { count, error } = await sb.from(GAME_TABLE[k]).select('id', { count: 'exact', head: true }).eq('group_id', g.id);
    if (error) return;
    if (!count) { const { error: e } = await DEFAULT_GAME[k](g); if (e) throw e; }
    prepared.add(g.id + k);
  }));
}

// Tiempo real: un canal por evento. Cuando alguien hace algo, avisa ("ping")
// y los demás recargan al instante. Los datos se leen siempre con las reglas de seguridad.
let liveCh = null;
function goLive(groupId, onPing) {
  stopLive();
  liveCh = sb.channel('pe-' + groupId, { config: { broadcast: { self: false } } });
  liveCh.on('broadcast', { event: 'ping' }, () => onPing()).subscribe();
}
function ping() {
  try { liveCh?.send({ type: 'broadcast', event: 'ping', payload: {} }); } catch { /* sin conexión: queda el sondeo */ }
}
function stopLive() { if (liveCh) { sb.removeChannel(liveCh); liveCh = null; } }

// Evita cargas superpuestas cuando llegan varios avisos juntos
function serial(fn) {
  let running = false, again = false;
  const run = async () => {
    if (running) { again = true; return; }
    running = true;
    try { await fn(); } catch { /* se reintenta en el próximo aviso */ }
    finally { running = false; if (again) { again = false; run(); } }
  };
  return run;
}

const readLines = (text) => String(text || '').split('\n').map((s) => s.trim()).filter(Boolean);
const linesBox = (name, items, rows = 8) =>
  `<textarea name="${name}" rows="${rows}">${esc(items.join('\n'))}</textarea>`;

// Encabezado común de las páginas de un juego
async function gamePage(code, key) {
  app.innerHTML = '<p class="loading">Cargando…</p>';
  const g = await loadGroup(code);
  if (!g) return null;
  if (!groupGames(g).includes(key)) {
    app.innerHTML = `<section class="card center"><p>Este juego no está activo en el evento.</p>
      <a class="btn" href="#/g/${esc(code)}">Volver al evento</a></section>`;
    return null;
  }
  const isOwner = g.owner_id === user.id;
  if (isOwner) await ensureDefaults(g, [key]).catch(() => {});
  return { g, isOwner };
}

// Lista de partidas de un juego (Bingo, Votaciones, Concursos)
async function renderGameList(code, key, opts) {
  const page = await gamePage(code, key);
  if (!page) return;
  const { g, isOwner } = page;
  const { data: items, error } = await sb.from(GAME_TABLE[key]).select('*')
    .eq('group_id', g.id).order('created_at', { ascending: false });
  if (error) throw error;
  const G = GAMES[key];
  app.innerHTML = `
    <a href="#/g/${esc(code)}" class="link small back">← ${esc(g.name)}</a>
    ${gameHero(G.icon, G.name, opts.intro)}
    ${items.map((it) => `
      <a class="card trivia-item" href="#/g/${esc(code)}/${key}/${it.id}">
        <span><strong>${esc(it.title)}</strong><span class="muted small">${opts.status(it)}</span></span>
        <span class="btn primary">Entrar ▶</span>
      </a>`).join('') || '<section class="card center"><p class="muted">Todavía no hay nada aquí.</p></section>'}
    ${isOwner ? `<div class="center"><button class="btn" id="add-item">➕ ${opts.addLabel}</button></div>` : ''}`;
  const add = $('#add-item');
  if (add) add.onclick = () => busy(add, async () => {
    const { data: id, error: e } = await opts.create(g);
    if (e) throw e;
    ping();
    go(`#/g/${code}/${key}/${id}`);
  });
}

/* ---------- 🎱 BINGO ---------- */
const bingoLabel = (st, n) => (n === 0 ? '⭐' : st.mode === 'numbers' ? String(n) : st.words[n - 1]);

async function renderBingo(code, id) {
  const page = await gamePage(code, 'bingo');
  if (!page) return;
  const { g, isOwner } = page;
  app.innerHTML = `
    <a href="#/g/${esc(code)}/bingo" class="link small back">← Bingos</a>
    <div id="tv"><p class="loading">Cargando…</p></div>
    ${isOwner ? '<div id="admin"></div>' : ''}`;
  const tv = $('#tv');
  let st = null, key = '', lastDrawn = -1, celebrated = false;
  const markKey = () => `bingo:${id}:${(st.card || []).join('.')}`;
  const marks = () => new Set(JSON.parse(localStorage.getItem(markKey()) || '[]'));

  const load = async () => {
    const { data, error } = await sb.rpc('bingo_state', { p_game: id });
    if (error) throw error;
    st = data;
    const k = JSON.stringify([st.status, st.drawn, st.winner_name, st.players, st.title, st.rule, st.mode, st.card]);
    if (k !== key) { key = k; paint(); }
  };
  const reload = serial(load);

  const paint = () => {
    const drawn = st.drawn || [];
    const last = drawn[drawn.length - 1];
    const fresh = drawn.length > lastDrawn && lastDrawn >= 0;
    lastDrawn = drawn.length;
    const m = marks();
    const ruleText = st.rule === 'full' ? 'Gana quien llene todo el cartón' : 'Gana quien complete una línea (horizontal, vertical o diagonal)';
    if (st.status === 'finished' && !celebrated) { celebrated = true; celebrate(); }
    if (st.status !== 'finished') celebrated = false;
    tv.innerHTML = `
      <section class="card bingo">
        <div class="raffle-head">
          <div><h1 style="font-size:1.3rem">🎱 ${esc(st.title)}</h1><p class="muted small">${ruleText}</p></div>
          <span class="badge ${st.status === 'playing' ? 'live' : ''}">${{ lobby: 'Por empezar', playing: 'En juego', finished: 'Terminado' }[st.status]}</span>
        </div>
        ${st.status === 'finished' ? `
          <div class="winner landed"><div class="muted small">¡Tenemos ganador!</div>
            <div class="win-name" style="font-size:1.6rem">🏆 ${esc(st.winner_name)}${st.winner_me ? ' (¡tú!)' : ''}</div></div>` : ''}
        <div class="ball-row">
          <div class="ball ${fresh ? 'pop' : ''}">${last != null ? esc(bingoLabel(st, last)) : '?'}</div>
          <div class="muted small">${drawn.length ? `Balota ${drawn.length} de ${st.pool}` : 'Aún no sale ninguna balota'}</div>
        </div>
        ${drawn.length > 1 ? `<div class="drawn">${drawn.slice(0, -1).reverse().map((n) => `<span>${esc(bingoLabel(st, n))}</span>`).join('')}</div>` : ''}
        ${st.card ? `
          <p class="muted small center" style="margin:14px 0 6px">Tu cartón: toca las casillas que van saliendo</p>
          <div class="bingo-card ${st.mode}">
            ${st.card.map((n, i) => `<button class="cell ${n === 0 ? 'free dab' : ''} ${m.has(i) ? 'dab' : ''} ${n !== 0 && drawn.includes(n) ? 'called' : ''}"
              data-cell="${i}" ${n === 0 ? 'disabled' : ''}>${esc(bingoLabel(st, n))}</button>`).join('')}
          </div>
          ${st.status === 'playing' ? '<button class="btn primary block bingo-btn" data-act="claim">¡BINGO! 🎉</button>' : ''}`
        : '<p class="muted">Este bingo necesita al menos 24 palabras.</p>'}
        ${isOwner ? `
          <div class="tv-host">
            <span class="muted small">${st.players} ${st.players === 1 ? 'cartón' : 'cartones'} en juego</span>
            ${st.status === 'finished'
              ? '<button class="btn" data-act="restart">Jugar de nuevo</button>'
              : `<button class="btn primary" data-act="draw">${drawn.length ? 'Sacar otra balota 🎱' : 'Empezar: sacar balota 🎱'}</button>`}
          </div>` : st.status === 'lobby' ? '<p class="muted small center">Esperando a que el organizador saque la primera balota…</p>' : ''}
      </section>`;
    const admin = $('#admin');
    if (admin) admin.hidden = st.status === 'playing';
  };

  tv.onclick = (ev) => {
    const b = ev.target.closest('button');
    if (!b) return;
    if (b.dataset.cell != null) {
      const m = marks(), i = Number(b.dataset.cell);
      if (m.has(i)) m.delete(i); else m.add(i);
      localStorage.setItem(markKey(), JSON.stringify([...m]));
      b.classList.toggle('dab');
      return;
    }
    const act = b.dataset.act;
    if (act === 'draw') return busy(b, async () => {
      const { error } = await sb.rpc('bingo_draw', { p_game: id }); if (error) throw error; ping(); await load();
    });
    if (act === 'claim') return busy(b, async () => {
      const { data: won, error } = await sb.rpc('bingo_claim', { p_game: id }); if (error) throw error;
      if (won) { ping(); await load(); } else toast('Todavía no tienes bingo. ¡Revisa tu cartón! 👀', true);
    });
    if (act === 'restart') {
      if (!confirm('¿Jugar de nuevo? Todos reciben un cartón nuevo.')) return;
      return busy(b, async () => {
        const { error } = await sb.rpc('bingo_restart', { p_game: id }); if (error) throw error; ping(); await load();
      });
    }
  };

  await load();
  if (isOwner) {
    $('#admin').innerHTML = `
      <section class="card">
        <details>
          <summary><h2>✏️ Editar bingo</h2></summary>
          <form id="bingo-edit" class="stack">
            <label>Nombre<input name="title" required maxlength="80" value="${esc(st.title)}"></label>
            <div class="row">
              <label>Cartón con
                <select name="mode">
                  <option value="words" ${st.mode === 'words' ? 'selected' : ''}>Palabras</option>
                  <option value="numbers" ${st.mode === 'numbers' ? 'selected' : ''}>Números del 1 al 75</option>
                </select></label>
              <label>Para ganar
                <select name="rule">
                  <option value="line" ${st.rule === 'line' ? 'selected' : ''}>Una línea</option>
                  <option value="full" ${st.rule === 'full' ? 'selected' : ''}>Cartón lleno</option>
                </select></label>
            </div>
            <label>Palabras (una por línea, mínimo 24)${linesBox('words', st.words.length ? st.words : BINGO_WORDS, 10)}</label>
            <div class="actions">
              <button class="btn primary" type="submit">Guardar cambios</button>
              <button class="btn" type="button" id="bingo-reset-words">Restaurar palabras navideñas</button>
              <button class="btn danger" type="button" id="bingo-del">Eliminar bingo</button>
            </div>
            <p class="muted small" style="margin:0">Al guardar, todos reciben un cartón nuevo.</p>
          </form>
        </details>
      </section>`;
    const f = $('#bingo-edit');
    $('#bingo-reset-words').onclick = () => { f.elements.words.value = BINGO_WORDS.join('\n'); };
    f.onsubmit = (ev) => {
      ev.preventDefault();
      busy(ev.submitter, async () => {
        const { error } = await sb.rpc('update_bingo', { p_game: id, p_title: f.elements.title.value.trim(),
          p_mode: f.elements.mode.value, p_words: readLines(f.elements.words.value), p_rule: f.elements.rule.value });
        if (error) throw error;
        toast('Bingo actualizado'); ping(); await load();
      });
    };
    $('#bingo-del').onclick = (ev) => {
      if (!confirm('¿Eliminar este bingo? No se puede deshacer.')) return;
      busy(ev.target, async () => {
        const { error } = await sb.rpc('delete_bingo', { p_game: id }); if (error) throw error;
        ping(); go(`#/g/${code}/bingo`);
      });
    };
    $('#admin').hidden = st.status === 'playing';
  }
  goLive(g.id, reload);
  every(5000, reload);
}

/* ---------- 🗳️ ¿QUIÉN ES MÁS PROBABLE? ---------- */
async function renderVotes(code, id) {
  const page = await gamePage(code, 'votos');
  if (!page) return;
  const { g, isOwner } = page;
  app.innerHTML = `
    <a href="#/g/${esc(code)}/votos" class="link small back">← Votaciones</a>
    <div id="tv"><p class="loading">Cargando…</p></div>
    ${isOwner ? '<div id="admin"></div>' : ''}`;
  const tv = $('#tv');
  let st = null, key = '', autoSent = -1, shown = '';

  const load = async () => {
    const { data, error } = await sb.rpc('vote_state', { p_game: id });
    if (error) throw error;
    st = data;
    const k = JSON.stringify([st.status, st.current, st.voted, st.my_vote, st.players, st.results, st.title, st.total]);
    if (k !== key) { key = k; paint(); }
    if (st.is_owner && st.status === 'voting' && st.voted >= st.players && autoSent !== st.current) {
      autoSent = st.current;
      control('reveal').catch(() => { autoSent = -1; });
    }
  };
  const reload = serial(load);
  const control = async (action) => {
    const { error } = await sb.rpc('vote_control', { p_game: id, p_action: action });
    if (error) throw error;
    ping(); await load();
  };

  const paint = () => {
    const owner = st.is_owner;
    const last = st.current + 1 >= st.total;
    const admin = $('#admin');
    if (admin) admin.hidden = !['lobby', 'finished'].includes(st.status);
    if (st.status === 'lobby') {
      tv.innerHTML = `
        <section class="card center tv-lobby">
          <div class="tv-big" aria-hidden="true">🗳️</div>
          <h1>${esc(st.title)}</h1>
          <p class="muted">${st.total} ${st.total === 1 ? 'frase' : 'frases'} · votación secreta</p>
          <p>${owner ? 'Cuando todos tengan esto abierto, empieza.' : 'Esperando a que el organizador empiece…'}</p>
          ${owner ? '<button class="btn primary block" data-act="next">Empezar ▶</button>' : '<div class="dots" aria-hidden="true"><i></i><i></i><i></i></div>'}
        </section>`;
    } else if (st.status === 'voting') {
      tv.innerHTML = `
        <section class="card">
          <div class="tv-top"><span class="muted small">Frase ${st.current + 1} de ${st.total}</span>
            <span class="muted small">${st.voted}/${st.players} votaron</span></div>
          <h2 class="tv-question" style="margin-top:10px">${esc(st.prompt)}</h2>
          <div class="who-grid">
            ${st.members.map((m) => `
              <button class="who ${st.my_vote === m.id ? 'chosen' : ''}" data-vote="${m.id}">
                ${avatar(m.name, m.avatar_url, 44)}<span>${esc(m.name)}${m.id === user.id ? ' <small class="muted">(tú)</small>' : ''}</span></button>`).join('')}
          </div>
          <p class="center tv-status">${st.my_vote ? '✓ Voto enviado (puedes cambiarlo hasta que se revele)' : 'Toca a la persona que escojas'}</p>
          ${owner ? '<div class="tv-host"><span class="muted small">Se revela sola cuando todos voten</span><button class="btn" data-act="reveal">Revelar ahora</button></div>' : ''}
        </section>`;
    } else if (st.status === 'reveal') {
      const res = st.results || [];
      const max = res[0]?.votes || 1;
      const tag = String(st.current);
      if (res.length && shown !== tag) { shown = tag; celebrate(); }
      tv.innerHTML = `
        <section class="card">
          <div class="tv-top"><span class="muted small">Frase ${st.current + 1} de ${st.total}</span></div>
          <h2 class="tv-question" style="margin-top:10px">${esc(st.prompt)}</h2>
          ${res.length ? `
            <div class="vote-winner">${avatar(res[0].name, res[0].avatar_url, 72)}<strong>👑 ${esc(res[0].name)}</strong>
              <span class="muted small">${res[0].votes} ${res[0].votes === 1 ? 'voto' : 'votos'}</span></div>
            <ul class="bars">${res.map((r) => `
              <li>${avatar(r.name, r.avatar_url, 28)}<span class="nm">${esc(r.name)}</span>
                <span class="bar"><i style="width:${(r.votes / max) * 100}%"></i></span><b>${r.votes}</b></li>`).join('')}</ul>`
            : '<p class="muted center">Nadie votó en esta frase 🤷</p>'}
          ${owner ? `<button class="btn primary block" data-act="next">${last ? 'Terminar 🏁' : 'Siguiente frase ▶'}</button>
              <button class="link small stop-link" data-act="restart">⏹ Detener y volver al inicio (para editar frases)</button>`
            : '<p class="muted small center">El organizador pasará a la siguiente frase…</p>'}
        </section>`;
    } else {
      tv.innerHTML = `
        <section class="card center">
          <div class="tv-big" aria-hidden="true">🏁</div>
          <h1>¡Fin de la votación!</h1>
          <p class="muted">Gracias por votar. ${owner ? 'Puedes editar las frases abajo y jugar otra vez.' : ''}</p>
          ${owner ? '<button class="btn" data-act="restart">Jugar de nuevo</button>' : ''}
        </section>`;
    }
  };

  tv.onclick = (ev) => {
    const b = ev.target.closest('button');
    if (!b) return;
    if (b.dataset.vote) {
      const target = b.dataset.vote;
      st.my_vote = target; key = ''; paint();
      sb.rpc('vote_cast', { p_game: id, p_target: target }).then(({ error }) => {
        if (error) toast(errMsg(error), true);
        ping(); reload();
      });
      return;
    }
    const act = b.dataset.act;
    if (!act) return;
    if (act === 'restart' && !confirm('¿Jugar de nuevo? Se borran los votos.')) return;
    if (act === 'next') autoSent = -1;
    busy(b, () => control(act));
  };

  await load();
  if (isOwner) {
    const { data: row } = await sb.from('vote_games').select('prompts').eq('id', id).single();
    $('#admin').innerHTML = `
      <section class="card">
        <details>
          <summary><h2>✏️ Editar frases</h2></summary>
          <form id="vote-edit" class="stack">
            <label>Nombre<input name="title" required maxlength="80" value="${esc(st.title)}"></label>
            <label>Frases (una por línea; quita o agrega las que quieras)${linesBox('prompts', row?.prompts || VOTE_PROMPTS, 12)}</label>
            <div class="actions">
              <button class="btn primary" type="submit">Guardar cambios</button>
              <button class="btn" type="button" id="vote-reset">Restaurar frases originales</button>
              <button class="btn danger" type="button" id="vote-del">Eliminar</button>
            </div>
          </form>
        </details>
      </section>`;
    const f = $('#vote-edit');
    $('#vote-reset').onclick = () => { f.elements.prompts.value = VOTE_PROMPTS.join('\n'); };
    f.onsubmit = (ev) => {
      ev.preventDefault();
      busy(ev.submitter, async () => {
        const { error } = await sb.rpc('update_vote_game', { p_game: id, p_title: f.elements.title.value.trim(), p_prompts: readLines(f.elements.prompts.value) });
        if (error) throw error;
        toast('Frases actualizadas'); ping(); await load();
      });
    };
    $('#vote-del').onclick = (ev) => {
      if (!confirm('¿Eliminar esta votación? No se puede deshacer.')) return;
      busy(ev.target, async () => {
        const { error } = await sb.rpc('delete_vote_game', { p_game: id }); if (error) throw error;
        ping(); go(`#/g/${code}/votos`);
      });
    };
    $('#admin').hidden = !['lobby', 'finished'].includes(st.status);
  }
  goLive(g.id, reload);
  every(4000, reload);
}

/* ---------- 🎡 RULETA DE RETOS ---------- */
const WHEEL_COLORS = ['#e5534b', '#2f7de1', '#d99a0b', '#2a9d63', '#9b59d0', '#ff7a45', '#16a3b8', '#d6457f'];

async function renderRoulette(code) {
  const page = await gamePage(code, 'ruleta');
  if (!page) return;
  const { g, isOwner } = page;
  const [{ data: games, error }, { data: members, error: e2 }] = await Promise.all([
    sb.from('roulette_games').select('*').eq('group_id', g.id).order('created_at').limit(1),
    sb.from('members').select('user_id, name, avatar_url').eq('group_id', g.id).order('name'),
  ]);
  if (error) throw error;
  if (e2) throw e2;
  let r = games[0];
  if (!r) {
    app.innerHTML = `<a href="#/g/${esc(code)}" class="link small back">← ${esc(g.name)}</a>
      <section class="card center"><p class="muted">El organizador aún no prepara la ruleta.</p></section>`;
    return;
  }
  const seg = 360 / members.length;
  const idxOf = (uid) => Math.max(0, members.findIndex((m) => m.user_id === uid));
  const angleFor = (spins, uid) => spins * 360 * 6 + (360 - (idxOf(uid) + 0.5) * seg);
  const grad = members.map((_, i) => `${WHEEL_COLORS[i % WHEEL_COLORS.length]} ${i * seg}deg ${(i + 1) * seg}deg`).join(',');
  const short = members.length > 10;

  app.innerHTML = `
    <a href="#/g/${esc(code)}" class="link small back">← ${esc(g.name)}</a>
    ${gameHero('🎡', esc(r.title), 'La ruleta escoge a alguien del evento y le asigna un reto.')}
    <section class="card center">
      <div class="wheel-wrap">
        <div class="wheel-pointer" aria-hidden="true">▼</div>
        <div class="wheel" id="wheel" style="background:conic-gradient(${grad})">
          ${members.map((m, i) => `<span class="wl" style="transform:rotate(${(i + 0.5) * seg}deg)"><b>${esc(short ? m.name.split(' ')[0].slice(0, 8) : m.name.slice(0, 14))}</b></span>`).join('')}
        </div>
      </div>
      <div id="result" class="spin-result" aria-live="polite"></div>
      ${isOwner ? '<button class="btn primary block" id="spin" style="margin-top:14px">Girar la ruleta 🎡</button>'
        : '<p class="muted small" style="margin-top:14px">El organizador hace girar la ruleta.</p>'}
    </section>
    ${isOwner ? `
      <section class="card">
        <details>
          <summary><h2>✏️ Editar retos</h2></summary>
          <form id="roulette-edit" class="stack">
            <label>Nombre<input name="title" required maxlength="80" value="${esc(r.title)}"></label>
            <label>Retos (uno por línea)${linesBox('challenges', r.challenges, 12)}</label>
            <div class="actions">
              <button class="btn primary" type="submit">Guardar retos</button>
              <button class="btn" type="button" id="roulette-reset">Restaurar retos originales</button>
            </div>
          </form>
        </details>
      </section>` : ''}`;

  const wheel = $('#wheel');
  const showResult = () => {
    $('#result').innerHTML = r.target_name ? `
      <div class="muted small">Le tocó a</div>
      <div class="win-name">🎯 ${esc(r.target_name)}${r.target_id === user.id ? ' (¡tú!)' : ''}</div>
      <div class="challenge">${esc(r.challenge)}</div>` : '<p class="muted">Aún no se ha girado.</p>';
  };
  wheel.style.transition = 'none';
  wheel.style.transform = `rotate(${r.target_id ? angleFor(0, r.target_id) : 0}deg)`;
  showResult();
  let spinsSeen = r.spins;

  const load = async () => {
    const { data, error: e } = await sb.from('roulette_games').select('*').eq('id', r.id).single();
    if (e) throw e;
    if (data.target_id && !members.some((m) => m.user_id === data.target_id)) {   // llegó alguien nuevo
      stopTimers(); return renderRoulette(code);
    }
    const prev = r; r = data;
    if (r.spins !== spinsSeen) {
      spinsSeen = r.spins;
      $('#result').innerHTML = '<p class="muted">Girando…</p>';
      if (prefs.motion === 'off') { showResult(); celebrate(); return; }
      wheel.style.transition = 'none';
      wheel.style.transform = `rotate(${prev.target_id ? angleFor(0, prev.target_id) : 0}deg)`;
      wheel.offsetWidth; // reinicia la animación
      wheel.style.transition = 'transform 4.5s cubic-bezier(.15,.85,.25,1)';
      wheel.style.transform = `rotate(${angleFor(1, r.target_id)}deg)`;
      setTimeout(() => { showResult(); celebrate(); }, 4600);
    }
  };
  const reload = serial(load);

  const spin = $('#spin');
  if (spin) spin.onclick = () => busy(spin, async () => {
    const { error: e } = await sb.rpc('roulette_spin', { p_game: r.id });
    if (e) throw e;
    ping(); await load();
    await new Promise((res) => setTimeout(res, 4600));
  });

  const f = $('#roulette-edit');
  if (f) {
    $('#roulette-reset').onclick = () => { f.elements.challenges.value = CHALLENGES.join('\n'); };
    f.onsubmit = (ev) => {
      ev.preventDefault();
      busy(ev.submitter, async () => {
        const { error: e } = await sb.rpc('update_roulette', { p_game: r.id, p_title: f.elements.title.value.trim(), p_challenges: readLines(f.elements.challenges.value) });
        if (e) throw e;
        toast('Retos guardados'); ping();
      });
    };
  }
  goLive(g.id, reload);
  every(5000, reload);
}

/* ---------- 🏆 CONCURSOS CON FOTO ---------- */
const PHOTO_BUCKET = 'playevent-fotos';

// Reduce la foto a máximo 900 px por lado (JPEG ~100 KB)
async function fitJpeg(file, max = 900) {
  const img = await new Promise((resolve, reject) => {
    const i = new Image();
    i.onload = () => resolve(i);
    i.onerror = () => reject(new Error('No se pudo leer la imagen'));
    i.src = URL.createObjectURL(file);
  });
  const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(img.naturalWidth * scale);
  canvas.height = Math.round(img.naturalHeight * scale);
  canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
  URL.revokeObjectURL(img.src);
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.82));
}

// Borra las fotos de concursos de un evento (o de un concurso)
async function purgePhotos(groupId, contestId = null) {
  const store = sb.storage.from(PHOTO_BUCKET);
  const folders = contestId ? [contestId]
    : ((await store.list(groupId, { limit: 1000 })).data || []).map((f) => f.name);
  for (const c of folders) {
    const { data: files } = await store.list(`${groupId}/${c}`, { limit: 1000 });
    if (files?.length) await store.remove(files.map((f) => `${groupId}/${c}/${f.name}`));
  }
}

async function renderContest(code, id) {
  const page = await gamePage(code, 'concurso');
  if (!page) return;
  const { g, isOwner } = page;
  app.innerHTML = `
    <a href="#/g/${esc(code)}/concurso" class="link small back">← Concursos</a>
    <div id="tv"><p class="loading">Cargando…</p></div>`;
  const tv = $('#tv');
  let st = null, key = '', celebrated = false, editing = false;

  const load = async () => {
    const { data, error } = await sb.rpc('contest_state', { p_contest: id });
    if (error) throw error;
    st = data;
    const k = JSON.stringify([st.status, st.entries, st.my_vote, st.voters, st.title]);
    if (k !== key && !editing) { key = k; paint(); }
  };
  const reload = serial(load);

  const paint = () => {
    const mine = st.entries.find((e) => e.me);
    const ranked = [...st.entries].sort((a, b) => (b.votes || 0) - (a.votes || 0));
    const top = ranked[0];
    if (st.status === 'closed' && top && !celebrated) { celebrated = true; celebrate(); }
    if (st.status !== 'closed') celebrated = false;
    const statusText = { open: '📸 Recibiendo fotos', voting: '🗳️ Votación abierta', closed: '🏁 Terminado' }[st.status];
    tv.innerHTML = `
      ${gameHero('🏆', esc(st.title), statusText)}
      ${st.status === 'closed' && top ? `
        <section class="card center">
          <div class="muted small">Ganador</div>
          <img class="contest-win" src="${esc(top.photo_url)}" alt="Foto de ${esc(top.name)}">
          <div class="win-name">👑 ${esc(top.name)}</div>
          <div class="muted small">${top.votes} ${top.votes === 1 ? 'voto' : 'votos'}</div>
        </section>` : ''}
      ${st.status === 'open' ? `
        <section class="card">
          <h2>${mine ? 'Tu foto ya está participando ✓' : 'Sube tu foto para participar'}</h2>
          <label class="btn primary block upload-btn">📷 ${mine ? 'Cambiar mi foto' : 'Tomar o escoger foto'}
            <input type="file" accept="image/*" id="photo-in" hidden></label>
          ${mine ? '<button class="btn block" style="margin-top:8px" data-remove="me">Quitar mi foto</button>' : ''}
        </section>` : ''}
      <section class="card">
        <h2>${st.status === 'voting' ? 'Toca la foto que más te guste' : `Participantes (${st.entries.length})`}</h2>
        ${st.status === 'voting' ? `<p class="muted small">No puedes votar por tu propia foto. ${st.voters} ${st.voters === 1 ? 'persona ha' : 'personas han'} votado.</p>` : ''}
        <div class="photo-grid">
          ${(st.status === 'closed' ? ranked : st.entries).map((e) => `
            <figure class="entry ${st.my_vote === e.user_id ? 'chosen' : ''} ${e.me ? 'mine' : ''}">
              <button class="entry-img" ${st.status === 'voting' && !e.me ? `data-vote="${e.user_id}"` : ''} aria-label="Foto de ${esc(e.name)}">
                <img src="${esc(e.photo_url)}" alt="" loading="lazy">
                ${st.my_vote === e.user_id ? '<span class="voted">✓ Tu voto</span>' : ''}
              </button>
              <figcaption>${esc(e.name)}${e.me ? ' <small class="muted">(tú)</small>' : ''}
                ${st.status === 'closed' ? ` · <b>${e.votes}</b>` : ''}
                ${isOwner && st.status === 'open' && !e.me ? `<button class="icon-btn" data-remove="${e.user_id}" aria-label="Quitar foto">${TRASH}</button>` : ''}</figcaption>
            </figure>`).join('') || '<p class="muted">Aún no hay fotos.</p>'}
        </div>
        ${isOwner ? `
          <div class="actions" style="margin-top:14px">
            ${st.status === 'open' ? `<button class="btn primary" data-act="voting" ${st.entries.length < 2 ? 'disabled' : ''}>Abrir votación 🗳️</button>` : ''}
            ${st.status === 'voting' ? '<button class="btn primary" data-act="close">Cerrar y ver ganador 🏆</button>' : ''}
            ${st.status !== 'open' ? '<button class="btn" data-act="reopen">Volver a recibir fotos</button>' : ''}
            <button class="btn" data-act="rename">✏️ Cambiar nombre</button>
            <button class="btn danger" data-act="delete">Eliminar</button>
          </div>` : ''}
      </section>`;
    const input = $('#photo-in');
    if (input) input.onclick = () => { editing = true; };   // que no se redibuje mientras escoge la foto
    if (input) input.addEventListener('cancel', () => { editing = false; });
    if (input) input.onchange = () => {
      editing = false;
      const file = input.files[0];
      if (!file) return;
      busy(null, async () => {
        toast('Subiendo foto…');
        const blob = await fitJpeg(file);
        const path = `${g.id}/${id}/${user.id}.jpg`;
        const store = sb.storage.from(PHOTO_BUCKET);
        const { error } = await store.upload(path, blob, { upsert: true, contentType: 'image/jpeg', cacheControl: '3600' });
        if (error) throw error;
        const url = `${store.getPublicUrl(path).data.publicUrl}?v=${Date.now()}`;
        const { error: e2 } = await sb.rpc('contest_submit', { p_contest: id, p_photo_url: url });
        if (e2) throw e2;
        toast('¡Tu foto está participando! 📸'); ping(); await load();
      });
    };
  };

  tv.onclick = (ev) => {
    const b = ev.target.closest('button');
    if (!b) return;
    if (b.dataset.vote) {
      const target = b.dataset.vote;
      return busy(null, async () => {
        const { error } = await sb.rpc('contest_vote', { p_contest: id, p_entry_user: target });
        if (error) throw error;
        toast('¡Voto registrado! Puedes cambiarlo mientras siga abierta'); ping(); await load();
      });
    }
    if (b.dataset.remove) {
      const who = b.dataset.remove === 'me' ? user.id : b.dataset.remove;
      if (!confirm(who === user.id ? '¿Quitar tu foto del concurso?' : '¿Quitar esta foto del concurso?')) return;
      return busy(b, async () => {
        const { error } = await sb.rpc('contest_remove_entry', { p_contest: id, p_user: who });
        if (error) throw error;
        await sb.storage.from(PHOTO_BUCKET).remove([`${g.id}/${id}/${who}.jpg`]);
        ping(); await load();
      });
    }
    const act = b.dataset.act;
    if (!act) return;
    if (act === 'rename') {
      editing = true;
      const title = prompt('Nombre del concurso:', st.title);
      editing = false;
      if (!title || !title.trim()) return;
      return busy(b, async () => {
        const { error } = await sb.rpc('update_contest', { p_contest: id, p_title: title.trim() });
        if (error) throw error;
        ping(); await load();
      });
    }
    if (act === 'delete') {
      if (!confirm('¿Eliminar este concurso con todas sus fotos? No se puede deshacer.')) return;
      return busy(b, async () => {
        await purgePhotos(g.id, id);
        const { error } = await sb.rpc('delete_contest', { p_contest: id });
        if (error) throw error;
        ping(); go(`#/g/${code}/concurso`);
      });
    }
    if (act === 'reopen' && !confirm('¿Volver a recibir fotos? Se borran los votos.')) return;
    busy(b, async () => {
      const { error } = await sb.rpc('contest_control', { p_contest: id, p_action: act });
      if (error) throw error;
      ping(); await load();
    });
  };

  await load();
  goLive(g.id, reload);
  every(5000, reload);
}

/* ---------- arranque ---------- */
applyTheme();
ensureSnow();
window.addEventListener('hashchange', route);

if (sb) {
  const { data } = await sb.auth.getSession();
  user = data.session?.user ?? null;
  loadPrefsFromAccount();
  sb.auth.onAuthStateChange((event, session) => {
    const changed = (session?.user?.id ?? null) !== (user?.id ?? null);
    user = session?.user ?? null;
    if (changed) {
      if (event === 'SIGNED_IN') loadPrefsFromAccount();
      setTimeout(route, 0); // fuera del callback para no bloquear el cliente de auth
    }
  });
}
route();
