import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

const app = document.getElementById('app');
const logoutBtn = document.getElementById('logout');

const configured = SUPABASE_URL && !SUPABASE_URL.includes('TU-PROYECTO');
const sb = configured ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;
let user = null;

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
  if (m.includes('Failed to fetch') || m.includes('NetworkError') || m.includes('Load failed'))
    return 'No se pudo conectar con Supabase. Revisa la URL en config.js, que el proyecto no esté pausado y tu conexión.';
  if (m.includes('Invalid API key')) return 'La clave de config.js no es válida (usa la anon/publishable)';
  if (m.includes('at least 6')) return 'La contraseña debe tener al menos 6 caracteres';
  if (m.includes('rate limit')) return 'Demasiados intentos, espera un momento';
  return m;
}

async function busy(btn, fn) {
  if (btn) btn.disabled = true;
  try { await fn(); }
  catch (e) { toast(errMsg(e), true); }
  finally { if (btn) btn.disabled = false; }
}

const TRASH = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2"
  stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>
  <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/></svg>`;

const EYE = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2"
  stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>`;
const EYE_OFF = `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2"
  stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3l18 18"/><path d="M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.6 6.6A17 17 0 0 0 2 12s3.5 7 10 7a9.7 9.7 0 0 0 5.4-1.6"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>`;

// La lista de deseos se guarda como texto, un deseo por línea.
const parseWishes = (text) => String(text || '').split('\n').map((s) => s.trim()).filter(Boolean);
const wishListHtml = (items) => `<ul class="wish-list">${items.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>`;

const myName = () => user?.user_metadata?.name || user?.email?.split('@')[0] || 'Yo';
const joinLink = (code) => `${location.origin}${location.pathname}#/unirse/${code}`;
const fmtDate = (d) => d
  ? new Date(d + 'T12:00:00').toLocaleDateString('es', { day: 'numeric', month: 'long', year: 'numeric' })
  : '';
// "50000" o "$ 50,000" -> "$50.000". Si no hay números, deja el texto igual.
const MIN_PLAYERS = 6; // mínimo de personas para sortear (igual que en draw_group)

const fmtMoney = (v) => {
  const digits = String(v ?? '').replace(/\D/g, '');
  if (!digits) return String(v ?? '').trim();
  return '$' + Number(digits.slice(0, 12)).toLocaleString('es-CO');
};
const go = (hash) => { if (location.hash === hash) route(); else location.hash = hash; };

/* ---------- router ---------- */
async function route() {
  if (!sb) return renderSetup();
  logoutBtn.hidden = !user;
  setFestive(!user);
  if (!user) return renderAuth();

  const [view, param] = (location.hash.slice(2) || '').split('/');
  try {
    if (view === 'unirse' && param) return await joinByCode(param.toUpperCase());
    if (view === 'g' && param) return await renderGroup(param.toUpperCase());
    return await renderHome();
  } catch (e) {
    app.innerHTML = `<section class="card center"><p>${esc(errMsg(e))}</p><a class="btn" href="#/">Volver</a></section>`;
  }
}

/* ---------- escena navideña (solo en el login) ---------- */
function setFestive(on) {
  document.body.classList.toggle('festive', on);
  if (!on || document.getElementById('snow')) return;
  const snow = document.createElement('div');
  snow.id = 'snow';
  snow.setAttribute('aria-hidden', 'true');
  const flakes = ['❄', '❅', '•', '❆', '•'];
  snow.innerHTML = Array.from({ length: 40 }, (_, i) => {
    const size = 8 + Math.random() * 14;
    return `<span style="left:${Math.random() * 100}%;font-size:${size}px;
      animation-duration:${7 + Math.random() * 9}s,${3 + Math.random() * 3}s;
      animation-delay:-${Math.random() * 14}s,-${Math.random() * 3}s;
      opacity:${0.4 + Math.random() * 0.6}">${flakes[i % flakes.length]}</span>`;
  }).join('');
  document.body.prepend(snow);
}

const LIGHTS = `<div class="lights" aria-hidden="true">${
  Array.from({ length: 11 }, (_, i) => `<i style="animation-delay:${(i % 4) * 0.35}s"></i>`).join('')}</div>`;

/* ---------- vistas ---------- */
function renderSetup() {
  app.innerHTML = `
    <section class="card">
      <h1>Falta configurar</h1>
      <p class="muted">Edita <code>config.js</code> con la URL y la clave pública de tu proyecto de Supabase.
      Revisa el README para los pasos.</p>
    </section>`;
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
        <label>Contraseña
          <span class="pass-field">
            <input name="password" type="password" required minlength="6"
              autocomplete="${signup ? 'new-password' : 'current-password'}">
            <button type="button" class="pass-toggle" id="eye" aria-label="Ver contraseña" title="Ver contraseña">${EYE}</button>
          </span></label>
        <button class="btn primary block" type="submit">${signup ? 'Crear cuenta' : 'Entrar'}</button>
      </form>
      <p class="switch">${signup ? '¿Ya tienes cuenta?' : '¿Primera vez?'}
        <button class="link" id="sw">${signup ? 'Entrar' : 'Crear cuenta'}</button></p>
    </section>`;

  $('#sw').onclick = () => renderAuth(signup ? 'login' : 'signup');
  $('#eye').onclick = () => {
    const input = $('input[name="password"]');
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    $('#eye').innerHTML = show ? EYE_OFF : EYE;
    const label = show ? 'Ocultar contraseña' : 'Ver contraseña';
    $('#eye').setAttribute('aria-label', label);
    $('#eye').title = label;
    input.focus();
  };
  $('#f').onsubmit = (ev) => {
    ev.preventDefault();
    const f = Object.fromEntries(new FormData(ev.target));
    busy(ev.submitter, async () => {
      if (signup) {
        const { data, error } = await sb.auth.signUp({
          email: f.email.trim(), password: f.password,
          options: { data: { name: f.name.trim() } },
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
  app.innerHTML = '<p class="loading">Cargando…</p>';
  const { data, error } = await sb.from('members')
    .select('joined_at, group:groups(name, code, drawn_at, event_date)')
    .eq('user_id', user.id)
    .order('joined_at', { ascending: false });
  if (error) throw error;
  const groups = (data || []).map((r) => r.group).filter(Boolean);

  app.innerHTML = `
    <h1>Hola, ${esc(myName())} 👋</h1>
    <p class="muted">Crea un grupo para tu familia o únete con un código.</p>

    ${groups.length ? `
    <section class="card">
      <h2>Mis grupos</h2>
      <ul class="list">
        ${groups.map((g) => `
          <li><a class="group-link" href="#/g/${esc(g.code)}">
            <span><strong>${esc(g.name)}</strong>
              ${g.event_date ? `<br><span class="muted small">${esc(fmtDate(g.event_date))}</span>` : ''}</span>
            <span class="badge ${g.drawn_at ? 'ok' : ''}">${g.drawn_at ? 'Sorteado' : 'Esperando'}</span>
          </a></li>`).join('')}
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
      <h2>Crear un grupo</h2>
      <form id="create">
        <label>Nombre del grupo<input name="name" required maxlength="80" placeholder="Navidad familia 2026"></label>
        <div class="row">
          <label>Presupuesto (opcional)<input name="budget" inputmode="numeric" maxlength="16" placeholder="$50.000"></label>
          <label>Fecha del intercambio<input name="date" type="date"></label>
        </div>
        <button class="btn primary block" type="submit">Crear grupo</button>
      </form>
    </section>`;

  $('#join').onsubmit = (ev) => {
    ev.preventDefault();
    go('#/unirse/' + new FormData(ev.target).get('code').trim().toUpperCase());
  };
  const budget = $('#create input[name="budget"]');
  budget.oninput = () => { budget.value = budget.value.replace(/\D/g, '') ? fmtMoney(budget.value) : ''; };

  $('#create').onsubmit = (ev) => {
    ev.preventDefault();
    const f = Object.fromEntries(new FormData(ev.target));
    busy(ev.submitter, async () => {
      const { data: code, error } = await sb.rpc('create_group', {
        p_name: f.name, p_my_name: myName(), p_budget: fmtMoney(f.budget) || null, p_date: f.date || null,
      });
      if (error) throw error;
      toast('Grupo creado. ¡Comparte el enlace!');
      go('#/g/' + code);
    });
  };
}

async function joinByCode(code) {
  app.innerHTML = '<p class="loading">Uniéndote al grupo…</p>';
  const { data, error } = await sb.rpc('join_group', { p_code: code, p_my_name: myName() });
  if (error) throw error;
  location.replace('#/g/' + data);
}

async function renderGroup(code) {
  app.innerHTML = '<p class="loading">Cargando…</p>';
  const { data: g, error } = await sb.from('groups').select('*').eq('code', code).maybeSingle();
  if (error) throw error;
  if (!g) {
    app.innerHTML = `
      <section class="card center">
        <p>No eres parte de este grupo todavía.</p>
        <div class="actions" style="justify-content:center">
          <a class="btn primary" href="#/unirse/${esc(code)}">Unirme</a>
          <a class="btn" href="#/">Volver</a>
        </div>
      </section>`;
    return;
  }

  const { data: members, error: e2 } = await sb.from('members')
    .select('user_id, name, wishlist').eq('group_id', g.id).order('joined_at');
  if (e2) throw e2;

  let match = null;
  if (g.drawn_at) {
    const { data, error: e3 } = await sb.rpc('my_match', { p_group: g.id });
    if (e3) throw e3;
    match = data?.[0] || null;
  }

  const isOwner = g.owner_id === user.id;
  const me = members.find((m) => m.user_id === user.id);
  const meta = [g.budget && `Presupuesto: ${fmtMoney(g.budget)}`, g.event_date && fmtDate(g.event_date)].filter(Boolean);
  const link = joinLink(g.code);
  const waText = encodeURIComponent(`🎁 Únete a nuestro amigo navideño "${g.name}": ${link}`);

  app.innerHTML = `
    <a href="#/" class="link small">← Mis grupos</a>
    <h1 style="margin-top:12px">${esc(g.name)}</h1>
    ${meta.length ? `<p class="muted">${meta.map(esc).join(' · ')}</p>` : ''}

    ${g.drawn_at ? `
      <section class="card">
        ${match ? `
          <button class="reveal" id="reveal" aria-label="Revelar a tu amigo navideño">
            <span class="face front"><span class="big">🎁</span><span>Toca para descubrir a tu amigo navideño</span></span>
            <span class="face back"><span class="muted small">Te tocó regalarle a</span>
              <span class="name">${esc(match.name)}</span>
              <span class="muted small">🤫 Es un secreto</span></span>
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
        <div class="share">
          <div><div class="muted small">Código</div><div class="code">${esc(g.code)}</div></div>
          <div class="actions">
            <button class="btn" id="copy">Copiar enlace</button>
            <a class="btn" target="_blank" rel="noopener" href="https://wa.me/?text=${waText}">WhatsApp</a>
          </div>
        </div>
        <p class="muted small">Cada persona crea su cuenta con su correo y queda en el grupo.
          ${isOwner ? 'Cuando estén todos, haz el sorteo.' : 'El organizador hará el sorteo cuando estén todos.'}</p>
        ${isOwner ? `<button class="btn primary block" id="draw" ${members.length < MIN_PLAYERS ? 'disabled' : ''}>
          ${members.length < MIN_PLAYERS ? (MIN_PLAYERS - members.length === 1 ? 'Falta 1 persona para sortear' : `Faltan ${MIN_PLAYERS - members.length} personas para sortear`) : 'Hacer el sorteo 🎲'}</button>` : ''}
      </section>`}

    <section class="card">
      <h2>Participantes (${members.length})</h2>
      <div>
        ${members.map((m) => `
          <div class="person">
            <span>${esc(m.name)}
              ${m.user_id === user.id ? '<span class="muted small">(tú)</span>' : ''}
              ${m.user_id === g.owner_id ? '<span class="badge">organiza</span>' : ''}</span>
            ${isOwner && !g.drawn_at && m.user_id !== user.id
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
    if (!confirm(`¿Quitar a ${m.name} del grupo?`)) return;
    busy(b, async () => {
      const { error } = await sb.rpc('remove_member', { p_group: g.id, p_user: m.user_id });
      if (error) throw error;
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

/* ---------- arranque ---------- */
logoutBtn.onclick = async () => { await sb.auth.signOut(); location.hash = '#/'; };
window.addEventListener('hashchange', route);

if (sb) {
  const { data } = await sb.auth.getSession();
  user = data.session?.user ?? null;
  sb.auth.onAuthStateChange((_event, session) => {
    const changed = (session?.user?.id ?? null) !== (user?.id ?? null);
    user = session?.user ?? null;
    if (changed) setTimeout(route, 0); // fuera del callback para no bloquear el cliente de auth
  });
}
route();
