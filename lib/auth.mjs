// התחברות עם Google (ID token מ-Google Identity Services) + סשן בעוגייה
import crypto from 'node:crypto';
import { db } from './db.mjs';

export const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
const SUPERS = (process.env.SUPERADMIN_EMAILS || '').toLowerCase().split(',').map(s => s.trim()).filter(Boolean);
const COOKIE = 'k61';
const DAYS = 60;

export async function verifyGoogle(idToken) {
  if (!GOOGLE_CLIENT_ID) throw new Error('התחברות Google עוד לא הוגדרה (GOOGLE_CLIENT_ID)');
  const r = await fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(idToken));
  const t = await r.json();
  if (!r.ok || t.aud !== GOOGLE_CLIENT_ID || !['accounts.google.com', 'https://accounts.google.com'].includes(t.iss) || t.email_verified !== 'true' || Number(t.exp) * 1000 < Date.now())
    throw new Error('אימות Google נכשל');
  return { sub: t.sub, email: t.email.toLowerCase(), name: t.name || t.email.split('@')[0], picture: t.picture || '' };
}

export function upsertUser(g) {
  const now = new Date().toISOString();
  db.prepare(`INSERT INTO users(google_sub,email,name,picture,created,last_seen) VALUES(?,?,?,?,?,?)
    ON CONFLICT(email) DO UPDATE SET google_sub=COALESCE(users.google_sub,excluded.google_sub), name=excluded.name, picture=excluded.picture, last_seen=excluded.last_seen`)
    .run(g.sub, g.email, g.name, g.picture, now, now);
  const u = db.prepare('SELECT * FROM users WHERE email=?').get(g.email);
  if (SUPERS.includes(u.email) && !u.is_super) db.prepare('UPDATE users SET is_super=1 WHERE id=?').run(u.id);
  return db.prepare('SELECT * FROM users WHERE id=?').get(u.id);
}

export function newSession(userId) {
  const token = crypto.randomBytes(24).toString('base64url');
  const exp = new Date(Date.now() + DAYS * 864e5).toISOString();
  db.prepare('INSERT INTO sessions(token,user_id,created,expires) VALUES(?,?,?,?)').run(token, userId, new Date().toISOString(), exp);
  return `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${DAYS * 86400}`;
}
export function endSession(req) {
  const t = readCookie(req); if (t) db.prepare('DELETE FROM sessions WHERE token=?').run(t);
  return `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;
}
function readCookie(req) {
  const m = (req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
  return m ? m[1] : null;
}
export function currentUser(req) {
  const t = readCookie(req); if (!t) return null;
  const u = db.prepare(`SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>?`).get(t, new Date().toISOString());
  if (!u || u.blocked) return null;
  if (!u.last_seen || Date.now() - Date.parse(u.last_seen) > 3600e3) db.prepare('UPDATE users SET last_seen=? WHERE id=?').run(new Date().toISOString(), u.id);
  return u;
}
export const publicUser = u => u && ({ id: u.id, name: u.name, email: u.email, picture: u.picture, is_super: !!u.is_super });
