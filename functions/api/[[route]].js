// Cloudflare Pages Function for /api/*. Needs a D1 database bound as DB (see DEPLOY_D1.md).
const enc = new TextEncoder();
const COOKIE = 'oh_session', MAX_AGE = 60 * 60 * 24 * 30;
const ITERATIONS = 100000; // the Workers PBKDF2 maximum
const USER_RE = /^[a-z0-9_]{3,24}$/, EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;

const json = (data, status = 200, extra = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...extra } });
const fail = (error, status = 400) => json({ error }, status);
const b64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const unb64 = (s) => Uint8Array.from(atob(s), (ch) => ch.charCodeAt(0));
const sha256 = async (s) => b64(await crypto.subtle.digest('SHA-256', enc.encode(s)));
const text = (v, max) => String(v ?? '').trim().slice(0, max);
const same = (a, b) => a.length === b.length && [...a].reduce((d, ch, i) => d | (ch.charCodeAt(0) ^ b.charCodeAt(i)), 0) === 0;
const cookie = (value, age, secure) => `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure ? '; Secure' : ''}`;
const publicUser = (p) => ({ id: p.id, username: p.username, displayName: p.display_name, email: p.email });
const unique = (e) => /UNIQUE/i.test(String(e?.message));

async function hashPassword(password, salt) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  return b64(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITERATIONS }, key, 256));
}

async function openSession(env, playerId, secure) {
  const token = b64(crypto.getRandomValues(new Uint8Array(32))).replace(/[+/=]/g, (ch) => ({ '+': '-', '/': '_', '=': '' })[ch]);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE expires_at < unixepoch()'),
    env.DB.prepare('INSERT INTO sessions (token_hash, player_id, expires_at) VALUES (?, ?, unixepoch() + ?)').bind(await sha256(token), playerId, MAX_AGE),
  ]);
  return cookie(token, MAX_AGE, secure);
}

const sessionToken = (request) => /(?:^|;\s*)oh_session=([\w-]+)/.exec(request.headers.get('cookie') || '')?.[1];

async function currentPlayer(request, env) {
  const token = sessionToken(request);
  if (!token) return null;
  return env.DB.prepare('SELECT p.* FROM sessions s JOIN players p ON p.id = s.player_id WHERE s.token_hash = ? AND s.expires_at > unixepoch()')
    .bind(await sha256(token)).first();
}

/** Clamp the fields the game relies on and keep any extra ones (garage/marketplace data will live in the same blob). */
function cleanSave(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const int = (n, max) => Math.min(max, Math.max(0, Math.floor(Number(n)) || 0));
  const progress = {};
  for (const [id, p] of Object.entries(raw.progress && typeof raw.progress === 'object' ? raw.progress : {}).slice(0, 32)) {
    if (/^[\w-]{1,32}$/.test(id) && p && typeof p === 'object') progress[id] = { level: Math.max(1, int(p.level, 999)), earned: int(p.earned, 1e9) };
  }
  const out = {
    ...raw, version: 2, cash: int(raw.cash, 1e9), progress,
    owned: Array.isArray(raw.owned) ? raw.owned.slice(0, 64).map((v) => (v ? 1 : 0)) : [1],
    lastMap: typeof raw.lastMap === 'string' ? raw.lastMap.slice(0, 32) : null,
  };
  delete out.cloudUser;
  return JSON.stringify(out).length <= 32768 ? out : null;
}

export async function onRequest({ request, env }) {
  if (!env.DB) return fail('d1_not_bound', 503);
  const url = new URL(request.url);
  const route = `${request.method} ${url.pathname.replace(/^\/api\/?/, '').replace(/\/+$/, '')}`;
  const secure = url.protocol === 'https:';
  try {
    if (request.method !== 'GET') {
      const origin = request.headers.get('origin');
      if (origin && new URL(origin).host !== url.host) return fail('bad_origin', 403); // CSRF: same-site calls only
      if (!(request.headers.get('content-type') || '').includes('application/json')) return fail('json_required', 415);
    }
    const body = request.method === 'GET' ? {} : await request.json().catch(() => ({}));

    if (route === 'POST register') {
      const username = text(body.username, 24).toLowerCase(), password = String(body.password ?? '');
      const email = text(body.email, 254).toLowerCase() || null;
      if (!USER_RE.test(username)) return fail('bad_username');
      if (password.length < 8 || password.length > 128) return fail('weak_password');
      if (email && !EMAIL_RE.test(email)) return fail('bad_email');
      const salt = crypto.getRandomValues(new Uint8Array(16));
      let id;
      try {
        id = (await env.DB.prepare('INSERT INTO players (username, display_name, email, pw_hash, pw_salt) VALUES (?, ?, ?, ?, ?)')
          .bind(username, text(body.displayName, 32) || username, email, await hashPassword(password, salt), b64(salt)).run()).meta.last_row_id;
      } catch (e) {
        if (unique(e)) return fail(/email/i.test(e.message) ? 'email_taken' : 'username_taken', 409);
        throw e;
      }
      const player = await env.DB.prepare('SELECT * FROM players WHERE id = ?').bind(id).first();
      return json({ user: publicUser(player) }, 200, { 'set-cookie': await openSession(env, id, secure) });
    }

    if (route === 'POST login') {
      const player = await env.DB.prepare('SELECT * FROM players WHERE username = ?').bind(text(body.username, 24).toLowerCase()).first();
      const given = await hashPassword(String(body.password ?? '').slice(0, 128), player ? unb64(player.pw_salt) : new Uint8Array(16));
      if (!player || !same(given, player.pw_hash)) return fail('bad_credentials', 401);
      await env.DB.prepare('UPDATE players SET last_login_at = unixepoch() WHERE id = ?').bind(player.id).run();
      return json({ user: publicUser(player) }, 200, { 'set-cookie': await openSession(env, player.id, secure) });
    }

    if (route === 'POST logout') {
      const token = sessionToken(request);
      if (token) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(token)).run();
      return json({ ok: true }, 200, { 'set-cookie': cookie('', 0, secure) });
    }

    const player = await currentPlayer(request, env);
    if (route === 'GET me') return json({ user: player ? publicUser(player) : null });
    if (!player) return fail('unauthorized', 401);

    if (route === 'PATCH me') {
      const email = text(body.email, 254).toLowerCase() || null;
      if (email && !EMAIL_RE.test(email)) return fail('bad_email');
      try {
        await env.DB.prepare('UPDATE players SET display_name = ?, email = ? WHERE id = ?').bind(text(body.displayName, 32) || player.username, email, player.id).run();
      } catch (e) {
        if (unique(e)) return fail('email_taken', 409);
        throw e;
      }
      return json({ user: publicUser(await env.DB.prepare('SELECT * FROM players WHERE id = ?').bind(player.id).first()) });
    }

    if (route === 'GET save') {
      const row = await env.DB.prepare('SELECT data, rev, updated_at FROM saves WHERE player_id = ?').bind(player.id).first();
      return json(row ? { save: JSON.parse(row.data), rev: row.rev, updatedAt: row.updated_at } : { save: null, rev: 0 });
    }

    if (route === 'PUT save') {
      const save = cleanSave(body.save), rev = Number(body.rev) || 0;
      if (!save) return fail('bad_save');
      const data = JSON.stringify(save);
      const done = rev === 0 // optimistic concurrency: a stale device cannot overwrite a newer save
        ? await env.DB.prepare('INSERT OR IGNORE INTO saves (player_id, data, cash) VALUES (?, ?, ?)').bind(player.id, data, save.cash).run()
        : await env.DB.prepare('UPDATE saves SET data = ?, cash = ?, rev = rev + 1, updated_at = unixepoch() WHERE player_id = ? AND rev = ?').bind(data, save.cash, player.id, rev).run();
      if (done.meta.changes) return json({ rev: rev + 1 });
      const current = await env.DB.prepare('SELECT data, rev FROM saves WHERE player_id = ?').bind(player.id).first();
      return json({ error: 'conflict', rev: current?.rev || 0, save: current ? JSON.parse(current.data) : null }, 409);
    }

    return fail('not_found', 404);
  } catch (e) {
    console.error('api error', route, e?.message);
    return fail('server_error', 500);
  }
}
