import { SAVE_KEY } from '../config.js';

/**
 * Cloud save + driver profile (Cloudflare Pages Functions + D1, see DEPLOY_D1.md).
 * Guests keep playing from localStorage exactly as before. Once signed in, every persist() is pushed to the
 * account's save a couple of seconds later. If the API is not reachable (e.g. plain `vite dev`) this stays dormant.
 */
const SYNC_DELAY = 2500;
const ERRORS = {
  bad_credentials: 'Wrong username or password.', username_taken: 'That username is taken.', email_taken: 'That email is already registered.',
  bad_username: 'Username: 3-24 letters, numbers or _.', weak_password: 'Password must be 8-128 characters.', bad_email: 'That email does not look right.',
};
const FRESH = () => ({ version: 2, cash: 0, owned: [1], progress: {}, lastMap: null });
const score = (s) => (s.cash | 0) + (s.owned || []).filter(Boolean).length * 500
  + Object.values(s.progress || {}).reduce((n, p) => n + Math.max(0, (p.level | 0) - 1) * 1000, 0);

let save = null, opts = {}, user = null, rev = 0, timer = 0, mode = 'login', ui = null;

async function call(path, method = 'GET', body) {
  try {
    const res = await fetch(`${globalThis.OH_API || '/api'}/${path}`, {
      method, credentials: 'same-origin', keepalive: method === 'PUT', headers: { 'content-type': 'application/json' },
      body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
    });
    return { status: res.status, data: await res.json().catch(() => null) };
  } catch { return { status: 0, data: null }; }
}

const writeLocal = () => { try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch { /* ignore */ } };
const note = (text) => { if (!ui) return; ui.q('note').dataset.status = text; render(); };
const msg = (text) => { if (ui) ui.q('msg').textContent = text; };

/** Replace the live save object's contents in place (the game and job system hold references to it). */
function adopt(remote) {
  for (const k of Object.keys(save)) delete save[k];
  Object.assign(save, FRESH(), remote);
  while (save.owned.length < opts.vehicleCount) save.owned.push(0);
  save.cloudUser = user.id;
  writeLocal();
  opts.onChange?.();
}

async function push(retry = 1) {
  clearTimeout(timer); timer = 0;
  if (!user) return false;
  const data = { ...save };
  delete data.cloudUser;
  const r = await call('save', 'PUT', { save: data, rev });
  if (r.status === 200) {
    rev = r.data.rev;
    note('Saved ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
    return true;
  }
  if (r.status === 409) { // another device saved first: keep whichever side has more progress
    rev = r.data?.rev || 0;
    if (r.data?.save && score(r.data.save) > score(save)) { adopt(r.data.save); note('Loaded a newer cloud save'); return true; }
    return retry ? push(retry - 1) : false;
  }
  if (r.status === 401) { user = null; render(); opts.toast?.('Signed out - sign in again to keep saving online'); } else note('Offline - progress is kept on this device');
  return false;
}

/** Called from persist(): saves to the cloud shortly after the last change. */
export function queueCloudSave() {
  if (!user) return;
  clearTimeout(timer);
  timer = setTimeout(push, SYNC_DELAY);
}

async function pull() {
  const r = await call('save');
  if (r.status !== 200) return note('Could not load the cloud save');
  rev = r.data.rev || 0;
  const remote = r.data.save;
  const foreign = save.cloudUser && save.cloudUser !== user.id; // this device's progress belongs to another account
  if (foreign || (remote && score(remote) >= score(save))) adopt(remote || FRESH());
  else { save.cloudUser = user.id; writeLocal(); } // guest progress becomes this account's first save
  await push();
}

async function submit() {
  const v = (k) => ui.q(k).value.trim();
  const body = { username: v('user'), password: ui.q('pass').value };
  if (mode === 'register') Object.assign(body, { displayName: v('name'), email: v('mail') });
  msg('...');
  const r = await call(mode, 'POST', body);
  if (r.status !== 200 || !r.data?.user) return msg(ERRORS[r.data?.error] || 'Something went wrong - try again.');
  user = r.data.user;
  ui.q('pass').value = '';
  msg(''); render();
  await pull();
  opts.toast?.('Signed in as ' + user.displayName);
  close();
}

async function saveDetails() {
  const r = await call('me', 'PATCH', { displayName: ui.q('name').value, email: ui.q('mail').value });
  if (r.status !== 200) return msg(ERRORS[r.data?.error] || 'Could not save details.');
  user = r.data.user; msg('Details saved.'); render();
}

async function logout() {
  if (!(await push())) return msg('Could not save your progress - check your connection before signing out.');
  await call('logout', 'POST');
  try { localStorage.removeItem(SAVE_KEY); } catch { /* ignore */ } // the next player on this device starts clean
  location.reload();
}

function render() {
  const state = user ? 'in' : mode;
  ui.root.querySelectorAll('[data-s]').forEach((el) => { el.hidden = !el.dataset.s.split(' ').includes(state); });
  for (const m of ['login', 'register']) ui.q('tab-' + m).classList.toggle('on', mode === m);
  ui.q('go').textContent = mode === 'login' ? 'Sign in' : 'Create account';
  ui.q('pass').autocomplete = mode === 'login' ? 'current-password' : 'new-password';
  ui.q('note').textContent = user
    ? `Signed in as ${user.displayName} (@${user.username}). ${ui.q('note').dataset.status || ''}`
    : 'Playing as a guest: progress stays on this device. Sign in to keep it online.';
  if (user) { ui.q('name').value = user.displayName; ui.q('mail').value = user.email || ''; }
  ui.btn.classList.toggle('on', !!user);
  ui.btn.title = user ? 'Account: ' + user.displayName : 'Sign in to save online';
}

const open = () => { ui.root.style.display = 'flex'; render(); };
const close = () => { if (ui) ui.root.style.display = 'none'; };

function buildUi() {
  const btn = document.createElement('button');
  btn.id = 'acct-btn'; btn.setAttribute('aria-label', 'Account and cloud save'); btn.textContent = '\u{1F464}';
  document.querySelector('.side')?.appendChild(btn);
  const root = document.createElement('div');
  root.id = 'acct'; root.className = 'screen'; root.style.display = 'none';
  root.innerHTML = `<div class="screen-inner acct-card">
    <h1>Driver profile</h1><p class="sub" id="acct-note"></p>
    <div class="acct-tabs" data-s="login register"><button class="tx" id="acct-tab-login">Sign in</button><button class="tx" id="acct-tab-register">Create account</button></div>
    <input id="acct-user" data-s="login register" placeholder="Username" autocomplete="username" maxlength="24" autocapitalize="none" spellcheck="false">
    <input id="acct-name" data-s="register in" placeholder="Display name" maxlength="32">
    <input id="acct-mail" data-s="register in" type="email" placeholder="Email (optional)" autocomplete="email" maxlength="254">
    <input id="acct-pass" data-s="login register" type="password" placeholder="Password (8+ characters)" maxlength="128">
    <button class="tx" id="acct-go" data-s="login register"></button>
    <button class="tx" id="acct-details" data-s="in">Save details</button>
    <button class="tx" id="acct-out" data-s="in">Sign out</button>
    <p class="hint" id="acct-msg"></p><button class="tx" id="acct-close">Close</button></div>`;
  document.body.appendChild(root);
  ui = { btn, root, q: (k) => root.querySelector('#acct-' + k) };
  btn.onclick = open;
  ui.q('close').onclick = close;
  root.onclick = (e) => { if (e.target === root) close(); };
  ui.q('tab-login').onclick = () => { mode = 'login'; render(); };
  ui.q('tab-register').onclick = () => { mode = 'register'; render(); };
  ui.q('go').onclick = submit;
  ui.q('details').onclick = saveDetails;
  ui.q('out').onclick = logout;
  ui.q('pass').onkeydown = (e) => { if (e.key === 'Enter') submit(); };
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && root.style.display !== 'none') close(); });
}

export async function initCloudSave(saveRef, options) {
  save = saveRef; opts = options;
  const me = await call('me');
  if (me.status !== 200 || !me.data || !('user' in me.data)) return console.info('[cloud] /api is not available here; progress stays on this device.');
  buildUi();
  user = me.data.user;
  render();
  if (user) await pull();
  document.addEventListener('visibilitychange', () => { if (document.hidden && timer) push(); });
  addEventListener('pagehide', () => { if (timer) push(); });
}
