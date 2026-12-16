import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';
import { BANK, PACKS } from './trivia-bank.js?v=14';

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
    <label>Detalles (opcional)<textarea name="notes" rows="2" maxlength="300" placeholder="Lugar, hora, reglas… Ej: Casa de la abuela, 7 p.m., regalo envuelto">${esc(g.notes || '')}</textarea></label>`;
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
  if (brand) brand.innerHTML = scene === 'secreto'
    ? '<span aria-hidden="true">🤫</span> Amigo Secreto'
    : '<span aria-hidden="true">🎁</span> Amigo Navideño';
  document.title = scene === 'secreto' ? 'Amigo Secreto' : 'Amigo Navideño';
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
      <p class="hero-title">Amigo Navideño</p>
      <p class="hero-sub">${joining
        ? 'Te invitaron a un sorteo 🎄 Entra o crea tu cuenta para unirte.'
        : 'Sorteo de regalos para la familia ✨'}</p>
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
      const { data: code, error } = await sb.rpc('create_group', { ...eventParams(ev.target), p_my_name: myName() });
      if (error) throw error;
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
        <a class="game-tile" href="#/g/${esc(g.code)}/rifa"><span class="gt-ico" aria-hidden="true">🎟️</span>
          <strong>Rifa</strong><span class="muted small">Escoge tu número y espera el sorteo</span></a>
        <a class="game-tile" href="#/g/${esc(g.code)}/trivia"><span class="gt-ico" aria-hidden="true">🧠</span>
          <strong>Trivia</strong><span class="muted small">Preguntas en vivo con puntaje</span></a>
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
        const { error } = await sb.rpc('update_group', { ...eventParams(ev.target), p_group: g.id });
        if (error) throw error;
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
    if (!confirm(`¿Eliminar "${g.name}" para todos? No se puede deshacer.`)) return;
    busy(del, async () => {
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
function stopTimers() { timers.forEach(clearInterval); timers.clear(); }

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
  app.innerHTML = '<p class="loading">Cargando…</p>';
  const g = await loadGroup(code);
  if (!g) return;
  const isOwner = g.owner_id === user.id;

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
    if (key === lastKey) return;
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
              ? `<button class="btn primary" data-draw="${r.id}" ${ts.length ? '' : 'disabled'}>Sortear 🎉</button>`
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
  every(3000, () => load().catch(() => {}));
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
  app.innerHTML = '<p class="loading">Cargando…</p>';
  const g = await loadGroup(code);
  if (!g) return;
  const isOwner = g.owner_id === user.id;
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
      const fromBank = shuffle(pool).slice(0, Math.max(0, Math.min(count, 50 - custom.length))).map(([q, ok, ...bad]) => {
        const options = shuffle([ok, ...bad]);
        return { q, options, correct: options.indexOf(ok) };
      });
      const questions = shuffle([...fromBank, ...custom]);
      if (!questions.length) throw new Error('Agrega al menos una pregunta');
      const { data: id, error: e } = await sb.rpc('create_trivia', {
        p_group: g.id, p_title: form.elements.title.value.trim() || PACKS[pack].title,
        p_seconds: Number(form.elements.seconds.value), p_questions: questions,
      });
      if (e) throw e;
      toast(`Trivia creada con ${questions.length} preguntas`);
      go(`#/g/${code}/trivia/${id}`);
    });
  };
}

/* ---------- TRIVIA: el juego en vivo ---------- */
async function renderTriviaGame(code, id) {
  app.innerHTML = '<p class="loading">Cargando…</p>';
  const g = await loadGroup(code);
  if (!g) return;
  app.innerHTML = `
    <a href="#/g/${esc(code)}/trivia" class="link small back">← Trivias</a>
    <div id="tv"><p class="loading">Cargando…</p></div>`;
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
    const k = JSON.stringify([st.status, st.current, st.answered, st.my_choice, st.players, shown ? st.scores : 0]);
    if (k !== key) { key = k; paint(); }
    autoReveal();
  };

  const control = (action) => sb.rpc('trivia_control', { p_trivia: id, p_action: action })
    .then(({ error }) => { if (error) throw error; return load(); });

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
          ${owner ? `<button class="btn primary block" data-act="next">${last ? 'Ver resultados finales 🏆' : 'Siguiente pregunta ▶'}</button>`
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

  await load();
  every(1500, () => load().catch(() => {}));
  every(200, tick);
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
