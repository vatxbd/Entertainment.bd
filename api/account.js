// /api/account — free accounts + favourites for entertainment.bd
// (Tayyib Vista). ONE self-contained serverless function (same pattern as
// api/chat.js and shikka.bd's api/account.ts): imports ONLY node:crypto and
// talks to Neon Postgres over its HTTP query API with global fetch — no
// driver, no new dependency.
//
// Env vars (set in Vercel; until then every action returns
// 503 {error:"not_configured"} and the UI hides account features, so the
// site keeps working unchanged):
//   DATABASE_URL  — Neon pooled connection string for the "entertainment" db
//   AUTH_SECRET   — long random string for signing session cookies
//                   (JWT_SECRET is accepted as a fallback name)
//
// Actions (POST /api/account, JSON body {action, ...}):
//   register         {name,email,password}        -> {account} + cookie
//   login            {email,password}             -> {account} + cookie
//   logout           {}                           -> {ok:true}
//   me               {}                           -> {account|null}
//   list-favourites  {}                           -> {favourites:[...]}
//   add-favourite    {itemId,itemType,title,url,thumbnailUrl} -> {ok:true}
//   remove-favourite {itemId}                     -> {ok:true}
//
// Login/registration are FREE. Public pages are untouched; guest browsing
// needs no account. Passwords are scrypt-hashed; sessions are HMAC-SHA256
// signed JWTs in an httpOnly cookie. Secrets are never logged.

import {
  createHmac,
  randomBytes,
  randomUUID,
  scryptSync,
  timingSafeEqual,
} from 'node:crypto';

const SESSION_COOKIE = 'tayyib_session';
const SESSION_DAYS = 30;

function env(name) {
  const v = process.env[name];
  return v && v.trim() !== '' ? v.trim() : undefined;
}

function sendJson(res, status, payload) {
  res.status(status).setHeader('Content-Type', 'application/json; charset=utf-8');
  res.send(JSON.stringify(payload));
}

// --- Neon HTTP query API ---------------------------------------------------

async function sql(query, params = []) {
  const connectionString = env('DATABASE_URL');
  if (!connectionString) throw new Error('not_configured');
  const host = new URL(connectionString).host;
  const resp = await fetch(`https://${host}/sql`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Neon-Connection-String': connectionString,
    },
    body: JSON.stringify({ query, params }),
  });
  if (!resp.ok) throw new Error(`database_error_${resp.status}`);
  const data = await resp.json();
  return Array.isArray(data.rows) ? data.rows : [];
}

let tablesReady = null;
function ensureTables() {
  if (!tablesReady) {
    tablesReady = (async () => {
      await sql(
        `CREATE TABLE IF NOT EXISTS users (
           id text PRIMARY KEY,
           email text UNIQUE NOT NULL,
           password_hash text NOT NULL,
           name text NOT NULL,
           created_at timestamptz NOT NULL DEFAULT now()
         )`,
      );
      await sql(
        `CREATE TABLE IF NOT EXISTS favourites (
           user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
           item_id text NOT NULL,
           item_type text NOT NULL DEFAULT '',
           title text NOT NULL DEFAULT '',
           url text NOT NULL DEFAULT '',
           thumbnail_url text NOT NULL DEFAULT '',
           created_at timestamptz NOT NULL DEFAULT now(),
           PRIMARY KEY (user_id, item_id)
         )`,
      );
    })().catch((err) => {
      tablesReady = null;
      throw err;
    });
  }
  return tablesReady;
}

// --- Password hashing (scrypt) ---------------------------------------------

function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  const parts = String(stored).split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const expected = Buffer.from(parts[2], 'hex');
  const actual = scryptSync(password, parts[1], 64);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

// --- Session JWT (HS256) ----------------------------------------------------

function signSession(userId) {
  const secret = env('AUTH_SECRET') || env('JWT_SECRET');
  if (!secret) return null;
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({ sub: userId, exp: Math.floor(Date.now() / 1000) + SESSION_DAYS * 24 * 60 * 60 }),
  ).toString('base64url');
  const sig = createHmac('sha256', secret).update(`${header}.${payload}`).digest('base64url');
  return `${header}.${payload}.${sig}`;
}

function verifySession(token) {
  const secret = env('AUTH_SECRET') || env('JWT_SECRET');
  if (!secret || !token) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const expected = createHmac('sha256', secret).update(`${parts[0]}.${parts[1]}`).digest();
  const actual = Buffer.from(parts[2], 'base64url');
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    if (!payload.sub || !payload.exp || payload.exp < Date.now() / 1000) return null;
    return String(payload.sub);
  } catch {
    return null;
  }
}

function sessionCookie(token) {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 24 * 60 * 60}`;
}

function readCookie(req, name) {
  const header = req.headers && req.headers.cookie;
  if (!header) return undefined;
  for (const part of String(header).split(';')) {
    const idx = part.indexOf('=');
    if (idx > 0 && part.slice(0, idx).trim() === name) return part.slice(idx + 1).trim();
  }
  return undefined;
}

function publicAccount(row) {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    createdAt: new Date(row.created_at).toISOString(),
  };
}


// Best-effort in-memory login throttle (per warm instance): slows
// credential stuffing. A shared store is the durable fix.
const loginAttempts = new Map()();
function loginThrottled(req, email) {
  const key = `${String(req.headers?.['x-forwarded-for'] || 'unknown').split(',')[0].trim()}:${email}`;
  const a = loginAttempts.get(key);
  return Boolean(a && a.resetAt > Date.now() && a.count >= 10);
}
function recordLoginFailure(req, email) {
  const key = `${String(req.headers?.['x-forwarded-for'] || 'unknown').split(',')[0].trim()}:${email}`;
  const now = Date.now(); const cur = loginAttempts.get(key);
  if (!cur || cur.resetAt <= now) loginAttempts.set(key, { count: 1, resetAt: now + 15 * 60 * 1000 });
  else cur.count += 1;
}
function clearLoginFailures(req, email) {
  const key = `${String(req.headers?.['x-forwarded-for'] || 'unknown').split(',')[0].trim()}:${email}`;
  loginAttempts.delete(key);
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return sendJson(res, 405, { error: 'method_not_allowed' });
  if (!env('DATABASE_URL') || !(env('AUTH_SECRET') || env('JWT_SECRET'))) {
    return sendJson(res, 503, { error: 'not_configured' });
  }

  let body = req.body || {};
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = {}; }
  }
  const action = String(body.action || '');

  try {
    await ensureTables();

    if (action === 'register') {
      const name = String(body.name || '').trim().slice(0, 100);
      const email = String(body.email || '').trim().toLowerCase().slice(0, 200);
      const password = String(body.password || '');
      if (!name) return sendJson(res, 400, { error: 'অনুগ্রহ করে আপনার নাম লিখুন।' });
      if (!email.includes('@')) return sendJson(res, 400, { error: 'সঠিক ইমেইল ঠিকানা লিখুন।' });
      if (password.length < 8) return sendJson(res, 400, { error: 'পাসওয়ার্ড কমপক্ষে ৮ অক্ষরের হতে হবে।' });
      const existing = await sql('SELECT id FROM users WHERE email = $1', [email]);
      if (existing.length > 0) {
        return sendJson(res, 409, { error: 'এই ইমেইলে আগেই account আছে। অনুগ্রহ করে লগিন করুন।' });
      }
      const id = randomUUID();
      const rows = await sql(
        `INSERT INTO users (id, email, password_hash, name)
         VALUES ($1, $2, $3, $4)
         RETURNING id, email, name, created_at`,
        [id, email, hashPassword(password), name],
      );
      const token = signSession(id);
      if (token) res.setHeader('Set-Cookie', sessionCookie(token));
      return sendJson(res, 201, { account: publicAccount(rows[0]) });
    }

    if (action === 'login') {
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      if (loginThrottled(req, email)) {
        return sendJson(res, 429, { error: 'অনেকবার চেষ্টা করা হয়েছে, কিছুক্ষণ পরে আবার চেষ্টা করুন।' });
      }
      const rows = await sql(
        'SELECT id, email, password_hash, name, created_at FROM users WHERE email = $1',
        [email],
      );
      if (rows.length === 0 || !verifyPassword(password, rows[0].password_hash)) {
        recordLoginFailure(req, email);
        return sendJson(res, 401, { error: 'ইমেইল বা পাসওয়ার্ড ভুল। আবার চেষ্টা করুন।' });
      }
      clearLoginFailures(req, email);
      const token = signSession(rows[0].id);
      if (token) res.setHeader('Set-Cookie', sessionCookie(token));
      return sendJson(res, 200, { account: publicAccount(rows[0]) });
    }

    if (action === 'logout') {
      res.setHeader('Set-Cookie', `${SESSION_COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`);
      return sendJson(res, 200, { ok: true });
    }

    const userId = verifySession(readCookie(req, SESSION_COOKIE));

    if (action === 'me') {
      if (!userId) return sendJson(res, 200, { account: null });
      const rows = await sql('SELECT id, email, name, created_at FROM users WHERE id = $1', [userId]);
      return sendJson(res, 200, { account: rows.length > 0 ? publicAccount(rows[0]) : null });
    }

    if (!userId) return sendJson(res, 401, { error: 'not_signed_in' });

    if (action === 'list-favourites') {
      const rows = await sql(
        `SELECT item_id, item_type, title, url, thumbnail_url, created_at
         FROM favourites WHERE user_id = $1 ORDER BY created_at DESC`,
        [userId],
      );
      return sendJson(res, 200, {
        favourites: rows.map((r) => ({
          itemId: r.item_id,
          itemType: r.item_type,
          title: r.title,
          url: r.url,
          thumbnailUrl: r.thumbnail_url,
          createdAt: new Date(r.created_at).toISOString(),
        })),
      });
    }

    if (action === 'add-favourite') {
      const itemId = String(body.itemId || '').trim().slice(0, 200);
      if (!itemId) return sendJson(res, 400, { error: 'itemId required' });
      await sql(
        `INSERT INTO favourites (user_id, item_id, item_type, title, url, thumbnail_url)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (user_id, item_id) DO NOTHING`,
        [
          userId,
          itemId,
          String(body.itemType || '').slice(0, 50),
          String(body.title || '').slice(0, 300),
          String(body.url || '').slice(0, 500),
          String(body.thumbnailUrl || '').slice(0, 500),
        ],
      );
      return sendJson(res, 200, { ok: true });
    }

    if (action === 'remove-favourite') {
      const itemId = String(body.itemId || '').trim().slice(0, 200);
      await sql('DELETE FROM favourites WHERE user_id = $1 AND item_id = $2', [userId, itemId]);
      return sendJson(res, 200, { ok: true });
    }

    return sendJson(res, 400, { error: 'unknown_action' });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'server_error';
    if (message === 'not_configured') return sendJson(res, 503, { error: 'not_configured' });
    return sendJson(res, 500, { error: 'server_error' });
  }
}
