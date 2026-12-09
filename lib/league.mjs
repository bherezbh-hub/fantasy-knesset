// ליגות, קבוצות, סגלים וחישוב רוטו
import { db, tx } from './db.mjs';
import crypto from 'node:crypto';
import { ilDay } from './jobs.mjs';

export const CATS = [
  ['hours', 'שעות במשכן'], ['votes', 'הצבעות במליאה'], ['committees', 'נוכחות בוועדות'],
  ['billsPrimary', 'הצ״ח — יוזם ראשי'], ['billsJoined', 'הצ״ח — הצטרף'], ['prelim', 'עברו טרומית'],
  ['third', 'עברו קריאה שלישית'], ['queries', 'שאילתות'], ['motions', 'הצעות לסדר ודיונים מהירים'],
];
export const ROSTER_SIZE = 12, TEAMS = 10;
const tok = () => crypto.randomBytes(12).toString('base64url');

export function createLeague({ name, start_day, end_day = null, teamNames = [] }) {
  const id = crypto.randomBytes(5).toString('base64url').toLowerCase().replace(/[^a-z0-9]/g, 'x');
  const admin = tok();
  tx(() => {
    db.prepare('INSERT INTO league(id,name,start_day,end_day,admin_token,created) VALUES(?,?,?,?,?,?)').run(id, name, start_day, end_day, admin, new Date().toISOString());
    const ins = db.prepare('INSERT INTO team(league_id,slot,name,owner,token) VALUES(?,?,?,?,?)');
    for (let i = 0; i < TEAMS; i++) ins.run(id, i, teamNames[i] || `קבוצה ${i + 1}`, '', tok());
  });
  return getAccess(id, admin);
}

// מי מחזיק את הקישור: מנהל הליגה, בעל קבוצה, או צופה
export function auth(leagueId, token) {
  if (!token) return { role: 'viewer' };
  const L = db.prepare('SELECT admin_token FROM league WHERE id=?').get(leagueId);
  if (L && safeEq(L.admin_token, token)) return { role: 'admin' };
  const t = db.prepare('SELECT id FROM team WHERE league_id=? AND token=?').get(leagueId, token);
  return t ? { role: 'owner', teamId: t.id } : { role: 'viewer' };
}
const safeEq = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

export function getAccess(id, admin) {
  const L = db.prepare('SELECT * FROM league WHERE id=?').get(id);
  if (!L || L.admin_token !== admin) return null;
  return { id, name: L.name, admin, teams: db.prepare('SELECT id,slot,name,token FROM team WHERE league_id=? ORDER BY slot').all(id) };
}

// סטטיסטיקה לכל ח"כ בטווח הליגה
export function mkStats(L) {
  const end = L.end_day || '9999-12-31';
  const rows = db.prepare(`SELECT cat, mk_id, SUM(val) v FROM ev WHERE day>=? AND day<=? GROUP BY cat, mk_id`).all(L.start_day, end);
  const out = {};
  for (const r of rows) (out[r.mk_id] ||= {})[r.cat] = Math.round(r.v * 10) / 10;
  return out;
}

export function standings(L) {
  const end = L.end_day || '9999-12-31';
  const teams = db.prepare('SELECT id,slot,name,owner FROM team WHERE league_id=? ORDER BY slot').all(L.id);
  // סכום לקבוצה: רק אירועים שקרו בזמן שהח"כ היה בסגל, ובתוך טווח הליגה
  const tot = db.prepare(`
    SELECT r.team_id, e.cat, SUM(e.val) v FROM roster r JOIN team t ON t.id=r.team_id
    JOIN ev e ON e.mk_id=r.mk_id AND e.day>=MAX(r.from_day,?) AND e.day<=MIN(COALESCE(r.to_day,'9999-12-31'),?)
    WHERE t.league_id=? GROUP BY r.team_id, e.cat`).all(L.start_day, end, L.id);
  const T = Object.fromEntries(teams.map(t => [t.id, Object.fromEntries(CATS.map(([c]) => [c, 0]))]));
  for (const r of tot) T[r.team_id][r.cat] = Math.round(r.v * 10) / 10;
  // קטגוריה "פעילה" = יש בה נתונים כלשהם בטווח הליגה
  const live = new Set(db.prepare('SELECT DISTINCT cat FROM ev WHERE day>=? AND day<=?').all(L.start_day, end).map(r => r.cat));
  const pts = Object.fromEntries(teams.map(t => [t.id, {}]));
  const anyRoster = db.prepare('SELECT 1 FROM roster r JOIN team t ON t.id=r.team_id WHERE t.league_id=? LIMIT 1').get(L.id);
  for (const [c] of CATS) {
    if (!live.has(c) || !anyRoster) continue;
    const o = teams.map(t => [T[t.id][c], t.id]).sort((a, b) => b[0] - a[0]);
    for (let i = 0; i < o.length;) {
      let j = i; while (j < o.length && o[j][0] === o[i][0]) j++;
      let s = 0; for (let k = i; k < j; k++) s += teams.length - k;
      for (let k = i; k < j; k++) pts[o[k][1]][c] = s / (j - i);
      i = j;
    }
  }
  const roster = db.prepare(`SELECT team_id, mk_id FROM roster WHERE to_day IS NULL AND team_id IN (SELECT id FROM team WHERE league_id=?)`).all(L.id);
  return {
    live: [...live],
    teams: teams.map(t => ({ ...t, mks: roster.filter(r => r.team_id === t.id).map(r => r.mk_id), totals: T[t.id], points: pts[t.id],
      total: Object.values(pts[t.id]).reduce((a, b) => a + b, 0) })).sort((a, b) => b.total - a.total || a.slot - b.slot),
  };
}

// שיוך ח"כ לקבוצה (או שחרור: teamId=null). סוגר את השורה הקודמת ופותח חדשה מהיום.
export function assign(L, mkId, teamId, day = ilDay()) {
  return tx(() => {
    const cur = db.prepare(`SELECT r.id, r.team_id, r.from_day FROM roster r JOIN team t ON t.id=r.team_id WHERE t.league_id=? AND r.mk_id=? AND r.to_day IS NULL`).get(L.id, mkId);
    if (cur && cur.team_id === teamId) return { ok: true };
    if (teamId != null) {
      const t = db.prepare('SELECT id FROM team WHERE id=? AND league_id=?').get(teamId, L.id);
      if (!t) throw new Error('קבוצה לא קיימת');
      const n = db.prepare('SELECT count(*) n FROM roster WHERE team_id=? AND to_day IS NULL').get(teamId).n;
      if (n >= ROSTER_SIZE) throw new Error('הסגל מלא');
    }
    // בזמן דראפט (הליגה לא נעולה): מוחקים במקום לסגור, כך שהסגל נחשב מתחילת הטווח
    const draft = !L.locked;
    if (cur) draft || cur.from_day >= day ? db.prepare('DELETE FROM roster WHERE id=?').run(cur.id) : db.prepare('UPDATE roster SET to_day=? WHERE id=?').run(prevDay(day), cur.id);
    if (teamId != null) db.prepare('INSERT INTO roster(team_id,mk_id,from_day) VALUES(?,?,?)').run(teamId, mkId, draft ? L.start_day : day);
    return { ok: true };
  });
}
function prevDay(d) { const t = new Date(d + 'T12:00:00Z'); t.setUTCDate(t.getUTCDate() - 1); return t.toISOString().slice(0, 10); }
